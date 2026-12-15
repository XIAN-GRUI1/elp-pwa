import { recoverUnifiedRestore } from "./unified-restore.mjs";
import { refreshStarMapMembers, starWordKey } from "./star-map.mjs";
import { openStarMapStore } from "./star-map-store.mjs";
import { createStarLinkUI } from "./star-link-ui.mjs";
import { captureLookupSession, restoreLookupSession } from "./learning-session.mjs";
import { shuffle, weightedSample as sampleWeighted, queueDirectionList as makeQueueDirectionList, preserveQueueDirections as keepQueueDirections } from "./learning-queue.mjs";
import { LOOP_REVIEW_MODE, normalizeEventList, progressStorageKey, normalizeProgressMap } from "./learning-records.mjs";
import { LIBRARIES, DICT_FILES, ETYMOLOGY_FILES, PHONETIC_FILES, INITIAL_LIBRARY, CORE_LIBRARY_FILES, WEIGHT_PRESETS, matchingWeightPreset, loadBuiltInLibrary, queryVocabulary, sharedEtymologyFor } from "./vocabulary.mjs";
import { nextReviewSchedule, formatIntervalLabel } from "./srs.mjs";
import { normalizeSpeechAccent, isSpeechSupported, speakText, stopSpeech } from "./speech.mjs";
import { linkedWordsForCard } from "./star-card-links.mjs";
import { privateWordKey, normalizePrivateWordList } from "./private-words.mjs";
import { uniqueBy, normalizeMeaning, normalizeSearchText } from "./search.mjs";
import { createDataClient } from "./data-client.mjs";
import { openLearningStore, reconcileLearningRecords, estimateStorageUsage } from "./learning-store.mjs";
import { localDateTimeValue, createTimelineUI } from "./timeline-ui.mjs";
import { createDateTimeDialogUI } from "./datetime-dialog.mjs";
import { createSpellingUI } from "./spelling-ui.mjs";
import { createPrivateLibraryUI } from "./private-library-ui.mjs";
import { createBackupUI } from "./backup-ui.mjs";

const INITIAL_LIBRARY_FILE = CORE_LIBRARY_FILES[INITIAL_LIBRARY];
const FETCH_TIMEOUT_MS = 45000;
const RUNTIME_DATA_CACHE_NAME = "elp-pwa-data-v1"; // Shared with service-worker.js.
const STORAGE_KEY = "elp-progress-v1";
const EVENTS_KEY = "elp-events-v1";
const QUIZ_MISTAKES_KEY = "elp-quiz-mistakes-v1";
const DEVICE_ID_KEY = "elp-device-id-v1";
const LINEAGE_KEY = "elp-backup-lineage-v1";
const TARGET_KEY = "elp-daily-target-v1";
const DIRECTION_KEY = "elp-direction-v1";
const DIRECTION_RATIO_KEY = "elp-direction-ratio-v1";
const SPEECH_ACCENT_KEY = "elp-speech-accent-v1";
const AUTO_PRONOUNCE_KEY = "elp-auto-pronounce-v1";
const THEME_KEY = "elp-theme-v1";
const WEIGHTS_KEY = "elp-library-weights-v1";
const CUSTOM_WEIGHTS_KEY = "elp-library-custom-weights-v1";
const PRIVATE_WORDS_KEY = "elp-private-words-v1";
const RESTORE_JOURNAL_KEY = "elp-restore-journal-v1";
const STAR_PRIVATE_JOURNAL_KEY = "elp-star-private-journal-v1";
const STORAGE_MODE_KEY = "elp-storage-mode-v1";
const dataClient = createDataClient();
let learningStore = null;
let storageOverflowed = localStorage.getItem(STORAGE_MODE_KEY) === "idb-overflow";
let searchRequestSeq = 0;
let libraryToggleFrame = null;
const perfMeasures = {};
function perfMark(name) { try { performance.mark(`elp:${name}`); } catch { /* ignore */ } }
function perfMeasure(name, start, end) {
  try {
    const entry = performance.measure(`elp:${name}`, `elp:${start}`, `elp:${end}`);
    perfMeasures[name] = Math.round(entry.duration * 10) / 10;
  } catch { /* ignore */ }
}
let backupOperationBusy = false;
function beginBackupOperation() {
  if (backupOperationBusy) throw new Error("正在写入备份，请稍候。");
  backupOperationBusy = true; document.body.inert = true;
  const quizPaused = !!state.quizAdvanceTimer;
  if (quizPaused) { clearTimeout(state.quizAdvanceTimer); state.quizAdvanceTimer = null; }
  return quizPaused;
}
function endBackupOperation(quizPaused) {
  backupOperationBusy = false; if (!restoreBlocked) document.body.inert = false;
  if (!restoreBlocked && quizPaused && state.quizAnswered) state.quizAdvanceTimer = setTimeout(() => { state.quizAdvanceTimer = null; next(); }, 900);
}
let starStore = null, starUi = null, pausedStarQuiz = false;
function withDataWriteLock(action) { return navigator.locks?.request ? navigator.locks.request("elp-data-write", action) : Promise.resolve().then(action); }
let restoreBlocked = false;
function recoverInterruptedRestore() {
  const saved = localStorage.getItem(RESTORE_JOURNAL_KEY);
  if (!saved) return;
  const entries = JSON.parse(saved);
  if (!Array.isArray(entries) && entries?.version === 2) return;
  const allowedKeys = [STORAGE_KEY, EVENTS_KEY, QUIZ_MISTAKES_KEY, LINEAGE_KEY, PRIVATE_WORDS_KEY, TARGET_KEY, DIRECTION_KEY, DIRECTION_RATIO_KEY, SPEECH_ACCENT_KEY, AUTO_PRONOUNCE_KEY, THEME_KEY, WEIGHTS_KEY, CUSTOM_WEIGHTS_KEY];
  if (!Array.isArray(entries) || entries.some(entry => !Array.isArray(entry) || entry.length !== 2 || !allowedKeys.includes(entry[0]) || (entry[1] !== null && typeof entry[1] !== "string"))) throw new Error("本地恢复记录已损坏，请保留独立备份并停止操作。");
  for (const [key, value] of entries) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
  localStorage.removeItem(RESTORE_JOURNAL_KEY);
}
function writeRestorableEntries(entries) {
  if (localStorage.getItem(STAR_PRIVATE_JOURNAL_KEY)) throw new Error("自建词与星图的上次保存尚未恢复，请重新打开页面。");
  if (restoreBlocked || localStorage.getItem(RESTORE_JOURNAL_KEY)) throw new Error("数据恢复未完成，请重新打开页面。");
  const original = entries.map(([key]) => [key, localStorage.getItem(key)]);
  localStorage.setItem(RESTORE_JOURNAL_KEY, JSON.stringify(original));
  try {
    for (const [key, value] of entries) localStorage.setItem(key, value);
    localStorage.removeItem(RESTORE_JOURNAL_KEY);
  } catch (error) {
    try { recoverInterruptedRestore(); }
    catch {
      restoreBlocked = true;
      document.body.inert = true;
      cancelWeightAnimation();
      alert("数据恢复未完成，请勿继续操作；释放存储空间后重新打开页面以重试恢复。");
      throw new Error("数据恢复未完成，请勿继续操作；释放存储空间后重新打开页面以重试恢复。");
    }
    throw new Error(`写入失败，原数据已恢复：${error.message}`, { cause: error });
  }
}
try { await withDataWriteLock(async () => {
  recoverInterruptedRestore();
  if (localStorage.getItem(RESTORE_JOURNAL_KEY)) {
    const recoveryStore = await openStarMapStore();
    try { await recoverUnifiedRestore(recoveryStore); } finally { recoveryStore.close(); }
  }
}); }
catch (error) {
  alert("上次数据恢复未完成，请勿继续操作；释放存储空间后重新打开页面以重试恢复。");
  throw error;
}
const EXPORT_PAGE_SIZE = 10;
const SEARCH_PAGE_SIZE = 10;
const EXPORT_RATINGS = ["hard", "mid", "easy"];
const state = { data: {}, phonetics: {}, phoneticsByKey: {}, etymologyEntries: {}, selected: ["cet6", "postgrad", "toefl", "sat"], selectedWords: [], selectedWordByKey: new Map(), selectedWordByWord: new Map(), searchIndex: [], mode: "learn", direction: loadDirection(), speechAccent: loadSpeechAccent(), autoPronounce: loadAutoPronounce(), lastAutoSpokenKey: "", theme: loadTheme(), weights: loadWeights(), customWeights: loadCustomWeights(), weightPreset: "custom", weightAnimation: null, queue: [], position: 0, lookupContext: null, loopReviewWords: [], loopReviewRangeTouched: false, activeDateTimeTarget: "", loopReviewQueue: [], loopReviewPosition: 0, loopReviewReviewedCount: 0, loopReviewActive: false, loopReviewRevealed: false, loopReviewQuizAnswered: false, loopReviewCurrentRated: false, revealed: false, quizAnswered: false, currentRated: false, quizAdvanceTimer: null, animateCard: false, search: "", searchExact: false, searchLogic: "all", searchPage: 1, exportQuery: "", exportRatings: [...EXPORT_RATINGS], exportPage: 1, exportEndAuto: true, deviceId: loadDeviceId(), parentBackupIds: loadParentBackupIds(), progress: loadProgress(), events: loadEvents(), quizMistakes: loadQuizMistakes(), dailyTarget: loadDailyTarget() };
const libraryWordListCache = new Map();
const TAB_ID = makeId("tab");
const syncChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("elp-learning-sync-v1") : null;
let postRatingRefreshFrame = null;
let postRatingRefreshTimer = null;
state.spellingScope = "library";
state.spellingKind = "full";
state.spellingAvailableCount = 0;
state.spellingRangeValid = true;
state.spellingEndAuto = true;
state.spellingAttempt = null;
state.privateWords = loadPrivateWords();
state.privateStorageRaw = localStorage.getItem(PRIVATE_WORDS_KEY);
state.starRecord = null;
state.starError = "星图正在准备，请稍后重试。";
state.data.private = state.privateWords;
state.builtInLibrariesReady = false;
state.builtInSupplementIndexReady = false;
state.starSupplementStatuses = Object.fromEntries(Object.keys(DICT_FILES).map(id => [id, "pending"]));
state.supplementLoadPromise = null;
state.builtInWordSet = new Set();
state.pendingPrivateImport = null;
state.privateEditorTab = "single";
state.failedLibraryIds = [];
state.libraryStatuses = Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, id === "private" ? "loaded" : "pending"]));
state.directionRatio = loadDirectionRatio();
state.queueDirections = [];
state.loopReviewQueueDirections = [];

function makeId(prefix) { if (globalThis.crypto?.randomUUID) return `${prefix}-${globalThis.crypto.randomUUID()}`; return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
function loadPersistentId(key, prefix) { try { const saved = String(localStorage.getItem(key) || "").trim(); if (saved) return saved; const created = makeId(prefix); localStorage.setItem(key, created); return created; } catch { return makeId(prefix); } }
function loadDeviceId() { return loadPersistentId(DEVICE_ID_KEY, "device"); }
function loadParentBackupIds() { try { const saved = JSON.parse(localStorage.getItem(LINEAGE_KEY)); return Array.isArray(saved) ? saved.filter(item => typeof item === "string" && item.trim()).slice(-8) : []; } catch { return []; } }
function saveParentBackupIds() { localStorage.setItem(LINEAGE_KEY, JSON.stringify(state.parentBackupIds)); }
function readJsonStorage(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function loadProgress() { return normalizeProgressMap(readJsonStorage(STORAGE_KEY) || {}); }
function loadEvents() { const saved = readJsonStorage(EVENTS_KEY); return Array.isArray(saved) ? normalizeEventList(saved) : []; }
function loadQuizMistakes() { const saved = readJsonStorage(QUIZ_MISTAKES_KEY); return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {}; }
function loadDailyTarget() { const saved = Number(localStorage.getItem(TARGET_KEY)); return Number.isFinite(saved) ? Math.min(200, Math.max(20, Math.round(saved))) : 20; }
function loadDirection() { const saved = localStorage.getItem(DIRECTION_KEY); return ["zh-en", "en-zh", "random"].includes(saved) ? saved : "en-zh"; }
function loadDirectionRatio() { const stored = localStorage.getItem(DIRECTION_RATIO_KEY); if (stored === null) return 75; const saved = Number(stored); return Number.isFinite(saved) ? Math.min(100, Math.max(0, Math.round(saved))) : 75; }
function loadSpeechAccent() { return normalizeSpeechAccent(localStorage.getItem(SPEECH_ACCENT_KEY)); }
function loadAutoPronounce() { return localStorage.getItem(AUTO_PRONOUNCE_KEY) === "1"; }
function loadTheme() { return localStorage.getItem(THEME_KEY) === "night" ? "night" : "day"; }
function loadWeights() { try { const saved = JSON.parse(localStorage.getItem(WEIGHTS_KEY)); return Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Number.isFinite(Number(saved?.[id])) ? Math.min(100, Math.max(0, Number(saved[id]))) : 25])); } catch { return { ...WEIGHT_PRESETS.equal }; } }
function loadCustomWeights() { try { const saved = JSON.parse(localStorage.getItem(CUSTOM_WEIGHTS_KEY)); if (!saved || typeof saved !== "object") return null; return Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Number.isFinite(Number(saved[id])) ? Math.min(100, Math.max(0, Number(saved[id]))) : 25])); } catch { return null; } }
function safeLocalSet(key, value) {
  try {
    localStorage.setItem(key, value);
    if (storageOverflowed && (key === STORAGE_KEY || key === EVENTS_KEY)) {
      storageOverflowed = false;
      try { localStorage.removeItem(STORAGE_MODE_KEY); } catch { /* ignore */ }
    }
    return true;
  } catch (error) {
    if (learningStore && (key === STORAGE_KEY || key === EVENTS_KEY)) {
      storageOverflowed = true;
      try { localStorage.setItem(STORAGE_MODE_KEY, "idb-overflow"); } catch { /* ignore */ }
      setDataBackupStatus("本地存储空间接近上限，学习记录已转由 IndexedDB 增量保存；建议定期导出备份。", true);
      return false;
    }
    throw error;
  }
}
function saveProgress() { safeLocalSet(STORAGE_KEY, JSON.stringify(state.progress)); }
function saveEvents() { safeLocalSet(EVENTS_KEY, JSON.stringify(state.events)); }
function saveQuizMistakes() { localStorage.setItem(QUIZ_MISTAKES_KEY, JSON.stringify(state.quizMistakes)); }
function saveDailyTarget() { localStorage.setItem(TARGET_KEY, String(state.dailyTarget)); }
function saveDirection() { localStorage.setItem(DIRECTION_KEY, state.direction); }
function saveDirectionRatio() { localStorage.setItem(DIRECTION_RATIO_KEY, String(state.directionRatio)); }
function saveSpeechAccent() { localStorage.setItem(SPEECH_ACCENT_KEY, state.speechAccent); }
function saveAutoPronounce() { localStorage.setItem(AUTO_PRONOUNCE_KEY, state.autoPronounce ? "1" : "0"); }
function saveTheme() { localStorage.setItem(THEME_KEY, state.theme); }
function saveWeights() { localStorage.setItem(WEIGHTS_KEY, JSON.stringify(state.weights)); }
function saveCustomWeights() { localStorage.setItem(CUSTOM_WEIGHTS_KEY, JSON.stringify(state.customWeights)); }
function loadPrivateWords() { return normalizePrivateWordList(readJsonStorage(PRIVATE_WORDS_KEY) || []); }
const backupStorageKeys = [STORAGE_KEY, EVENTS_KEY, QUIZ_MISTAKES_KEY, LINEAGE_KEY, PRIVATE_WORDS_KEY, TARGET_KEY, DIRECTION_KEY, DIRECTION_RATIO_KEY, SPEECH_ACCENT_KEY, AUTO_PRONOUNCE_KEY, THEME_KEY, WEIGHTS_KEY, CUSTOM_WEIGHTS_KEY];
function libraryWordsFor(id) {
  const entries = state.data[id] || [];
  const cached = libraryWordListCache.get(id);
  if (cached?.entries === entries) return cached.words;
  const words = entries.map(entry => ({ ...entry, source: id }));
  libraryWordListCache.set(id, { entries, words });
  return words;
}
function scheduleLibraryIndexing(ids = state.selected) {
  ids.forEach(id => {
    const entries = state.data[id];
    if (Array.isArray(entries)) {
      dataClient.indexLibrary(id, entries).catch(() => {});
    }
  });
}
function rebuildSelectedWordIndex() {
  state.selectedWords = state.selected.flatMap(libraryWordsFor);
  state.selectedWordByKey = new Map(state.selectedWords.map(word => [`${word.source}:${word.word}`, word]));
  state.selectedWordByWord = new Map();
  state.selectedWords.forEach(word => { if (!state.selectedWordByWord.has(word.word)) state.selectedWordByWord.set(word.word, word); });
  scheduleLibraryIndexing(state.selected);
}
function allSelectedWords() { return state.selectedWords; }
function allVocabularyWords() { return Object.keys(LIBRARIES).flatMap(id => (state.data[id] || []).map(entry => ({ ...entry, source: id }))); }
export function queryAllVocabulary(spelling) { return queryVocabulary(state.data, state.libraryStatuses, spelling); }
function selectedWordFor(word, source = "") { return state.selectedWordByKey.get(`${source}:${word}`) || state.selectedWordByWord.get(word); }
function currentWord() { return state.queue[state.position]; }
function saveLookupContext() {
  const snapshot = captureLookupSession(state);
  if (snapshot) state.lookupContext = snapshot;
}
function clearLookupContext() { state.lookupContext = null; }
function openLookupWord(word) {
  stopSpeech();
  state.lastAutoSpokenKey = "";
  saveLookupContext();
  const direction = currentDirection();
  state.queue = [word]; state.position = 0; state.revealed = true; state.quizAnswered = false; state.currentRated = false;
  state.queueDirections = [direction];
  renderCard(); centerStudyPanelAfterChange();
}
function returnToLearningQueue() {
  const restored = restoreLookupSession(state.lookupContext, queueDirectionList);
  if (!restored) return;
  stopSpeech();
  state.lastAutoSpokenKey = "";
  Object.assign(state, restored);
  document.querySelectorAll("[data-mode]").forEach(item => item.classList.toggle("active", item.dataset.mode === state.mode));
  setText("mode-title", modeTitle(state.mode)); syncLoopReviewControls(); renderCard(); centerStudyPanelAfterChange();
}
function modeTitle(mode) { return mode === "learn" ? "主动学习" : mode === "quiz" ? "快速测验" : mode === LOOP_REVIEW_MODE ? "循环复习" : mode === "spelling" ? "拼写练习" : "间隔复习"; }
function quizMistakeKey(word) { return `${word.source}:${word.word}`; }
function recordQuizMistake(word) {
  const now = Date.now();
  const key = quizMistakeKey(word);
  const old = state.quizMistakes[key];
  state.quizMistakes[key] = { word: word.word, source: word.source, count: (Number(old?.count) || 0) + 1, firstWrongAt: old?.firstWrongAt || now, lastWrongAt: now };
  saveQuizMistakes();
  renderQuizMistakes();
}
function renderQuizMistakes() {
  const list = document.getElementById("mistake-list");
  if (!list) return;
  const rows = Object.values(state.quizMistakes).map(item => {
    const word = selectedWordFor(item.word, item.source);
    return word ? { ...item, wordData: word } : null;
  }).filter(Boolean).sort((a, b) => (b.lastWrongAt || 0) - (a.lastWrongAt || 0));
  setText("mistake-count", `${rows.length} 题`);
  list.innerHTML = rows.length ? rows.map(item => `<button class="mistake-row" type="button" data-mistake-word="${escapeHtml(item.word)}" data-mistake-source="${escapeHtml(item.source)}"><span class="mistake-word">${escapeHtml(item.word)}</span><span class="mistake-meaning">${escapeHtml(meanings(item.wordData).join("；") || "暂无释义")}</span><span class="mistake-meta">答错 ${item.count} 次</span></button>`).join("") : "<div class='result-row'><span class='result-meaning'>还没有测验错题</span></div>";
  list.querySelectorAll(".mistake-row").forEach(button => button.addEventListener("click", () => {
    const match = selectedWordFor(button.dataset.mistakeWord, button.dataset.mistakeSource);
    if (!match) return;
    state.mode = "learn";
    document.querySelectorAll("[data-mode]").forEach(item => item.classList.toggle("active", item.dataset.mode === state.mode));
    setText("mode-title", modeTitle(state.mode)); syncLoopReviewControls();
    state.queue = [match]; state.queueDirections = queueDirectionList(state.queue); state.position = 0; state.revealed = true; state.quizAnswered = false; state.currentRated = false; renderCard(); centerStudyPanel();
  }));
}
function syncLoopReviewControls() { show("loop-review-controls", state.mode === LOOP_REVIEW_MODE); }
function saveLoopReviewSession() {
  if (!state.loopReviewActive) return;
  state.loopReviewQueue = state.queue;
  state.loopReviewQueueDirections = [...state.queueDirections];
  state.loopReviewPosition = state.position;
  state.loopReviewRevealed = state.revealed;
  state.loopReviewQuizAnswered = state.quizAnswered;
  state.loopReviewCurrentRated = state.currentRated;
}
function restoreLoopReviewSession() {
  if (!state.loopReviewActive) return false;
  state.queue = state.loopReviewQueue;
  state.queueDirections = state.loopReviewQueueDirections.length === state.queue.length ? [...state.loopReviewQueueDirections] : queueDirectionList(state.queue);
  state.position = state.loopReviewPosition;
  state.revealed = state.loopReviewRevealed;
  state.quizAnswered = state.loopReviewQuizAnswered;
  state.currentRated = state.loopReviewCurrentRated;
  renderCard();
  return true;
}
function loopReviewCandidates() {
  const startValue = document.getElementById("loop-review-start")?.value;
  const endValue = document.getElementById("loop-review-end")?.value;
  const start = new Date(startValue || "").getTime();
  const end = new Date(endValue || "").getTime();
  if (!startValue || !endValue || Number.isNaN(start) || Number.isNaN(end) || start > end) return { valid: false, words: [] };
  const candidates = new Map();
  state.events.filter(event => event.timestamp >= start && event.timestamp <= end && ["hard", "mid"].includes(event.rating)).forEach(event => {
    const word = selectedWordFor(event.word, event.source);
    if (word) candidates.set(`${word.source}:${word.word}`, word);
  });
  return { valid: true, words: [...candidates.values()] };
}
function applyLoopReviewRange() {
  setDefaultLoopReviewRange({ refreshEnd: true });
  const result = loopReviewCandidates();
  state.loopReviewWords = result.words;
  state.loopReviewQueue = shuffle(result.words);
  state.loopReviewQueueDirections = queueDirectionList(state.loopReviewQueue);
  state.loopReviewPosition = 0; state.loopReviewReviewedCount = 0; state.loopReviewActive = true;
  state.loopReviewRevealed = false; state.loopReviewQuizAnswered = false; state.loopReviewCurrentRated = false;
  state.queue = state.loopReviewQueue;
  state.queueDirections = [...state.loopReviewQueueDirections];
  state.position = state.loopReviewPosition; state.revealed = false; state.quizAnswered = false; state.currentRated = false;
  setText("loop-review-status", !result.valid ? "请选择有效的开始和结束时间。" : result.words.length ? `已找到 ${result.words.length} 个词，将持续循环训练。` : "所选时间段没有标记为“模糊”或“不认识”的单词。");
  renderCard();
}
function todayKey() { const now = new Date(); const pad = value => String(value).padStart(2, "0"); return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`; }
function todayLearnedCount() { return Object.values(state.progress).filter(item => item.last === todayKey()).length; }
function progressFor(word) { const source = typeof word === "object" ? word.source : ""; const value = typeof word === "object" ? word.word : word; const exact = state.progress[progressStorageKey(source, value)]; const legacy = state.progress[progressStorageKey("", value)]; return { word: value, source, seen: 0, correct: 0, wrong: 0, skipped: 0, due: 0, last: "", rating: "", ...(legacy || {}), ...(exact || {}) }; }
function applyEtymologyEntries(payload) {
  const entries = payload && typeof payload.entries === "object" && !Array.isArray(payload.entries) ? payload.entries : {};
  state.etymologyEntries = entries;
}
function exportEndValueFor(timestamp) { return localDateTimeValue(new Date(Number(timestamp) + 60000)); }
function syncExportEndToNow(timestamp = Date.now()) {
  if (!state.exportEndAuto) return;
  const input = document.getElementById("export-end");
  if (!input) return;
  const nextValue = exportEndValueFor(timestamp);
  const currentValue = input.value;
  const current = new Date(currentValue).getTime();
  const next = new Date(nextValue).getTime();
  if (!currentValue || !Number.isFinite(current) || next > current) {
    input.value = nextValue;
    syncDateTimeDisplays();
  }
}
function markProgress(word, rating) {
  const old = progressFor(word); const now = Date.now();
  const schedule = nextReviewSchedule(old, rating, now);
  const key = progressStorageKey(word.source, word.word);
  delete state.progress[progressStorageKey("", word.word)];
  const item = { word: word.word, source: word.source, seen: old.seen + 1, correct: old.correct + (rating === "easy" ? 1 : 0), wrong: old.wrong + (rating === "easy" || rating === "skip" ? 0 : 1), skipped: old.skipped + (rating === "skip" ? 1 : 0), due: schedule.due, interval: schedule.interval, ease: schedule.ease, streak: schedule.streak, last: todayKey(), rating };
  const event = { eventId: makeId("event"), timestamp: now, word: word.word, source: word.source, rating, mode: state.mode, localDay: todayKey(), timezoneOffsetMinutes: -new Date().getTimezoneOffset(), deviceId: state.deviceId };
  state.progress[key] = item;
  state.events.push(event);
  state.currentRated = true;
  syncExportEndToNow(now);
  learningStore?.putLearningDelta(key, item, event).catch(() => {});
  saveProgress();
  saveEvents();
  syncChannel?.postMessage({ type: "rating", tabId: TAB_ID, key, progressItem: item, event });
}
function schedulePostRatingRefresh() {
  if (postRatingRefreshFrame !== null || postRatingRefreshTimer !== null) return;
  // Let the new card paint before refreshing the lower, non-critical panels.
  postRatingRefreshFrame = requestAnimationFrame(() => {
    postRatingRefreshFrame = null;
    postRatingRefreshTimer = window.setTimeout(() => {
      postRatingRefreshTimer = null;
      updateStats();
      renderExportPreview();
    }, 0);
  });
}
function setText(id, value) { document.getElementById(id).textContent = value; }
function show(id, visible = true) { document.getElementById(id).classList.toggle("is-hidden", !visible); }
function meanings(word) { return uniqueBy((word.translations || []).map(t => { const translation = normalizeMeaning(t.translation); return `${translation}${t.type ? ` (${t.type})` : ""}`; }).filter(Boolean), value => value); }
function syncSearchLogicControls() {
  document.querySelectorAll("[data-search-logic]").forEach(button => {
    const active = button.dataset.searchLogic === state.searchLogic;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}
function setStatus(text, good = true) { const el = document.getElementById("load-status"); el.textContent = text; el.style.color = good ? "var(--green)" : "var(--red)"; }
function applyDailyTarget(value, persist = true) { const numeric = Number(value); state.dailyTarget = Number.isFinite(numeric) ? Math.min(200, Math.max(20, Math.round(numeric))) : 20; if (persist) saveDailyTarget(); document.getElementById("daily-target").value = state.dailyTarget; setText("daily-target-label", state.dailyTarget); }
function currentDirection() { return state.direction === "random" ? (state.queueDirections[state.position] || (state.directionRatio >= 50 ? "zh-en" : "en-zh")) : state.direction; }
function queueDirectionList(words) { return makeQueueDirectionList(words, state.direction, state.directionRatio); }
function preserveQueueDirections(words, directions, position, preserveCompleted) { return keepQueueDirections(words, directions, position, preserveCompleted, state.direction, state.directionRatio); }
function weightedSample(items, count) { return sampleWeighted(items, count, state.weights); }
function syncQueueDirectionAssignments(preserveCompleted = false) {
  state.queueDirections = preserveQueueDirections(state.queue, state.queueDirections, state.position, preserveCompleted);
  if (state.mode === LOOP_REVIEW_MODE && state.loopReviewActive) state.loopReviewQueueDirections = [...state.queueDirections];
  else if (state.loopReviewActive) state.loopReviewQueueDirections = preserveQueueDirections(state.loopReviewQueue, state.loopReviewQueueDirections, state.loopReviewPosition, preserveCompleted);
  if (state.lookupContext) state.lookupContext.queueDirections = preserveQueueDirections(state.lookupContext.queue, state.lookupContext.queueDirections || [], state.lookupContext.position, preserveCompleted);
}
function directionLabel() { return currentDirection() === "zh-en" ? "中文释义 → English" : "English → 中文"; }
function syncDirectionButtons() {
  document.querySelectorAll("[data-direction]").forEach(item => {
    const active = item.dataset.direction === state.direction;
    item.classList.toggle("active", active);
    item.setAttribute("aria-pressed", String(active));
  });
  const ratioInput = document.getElementById("direction-ratio");
  if (ratioInput) ratioInput.value = state.directionRatio;
  setText("direction-zh-ratio", `${state.directionRatio}%`);
  setText("direction-en-ratio", `${100 - state.directionRatio}%`);
  show("direction-ratio-control", state.direction === "random");
}
function syncSpeechControls() {
  const supported = isSpeechSupported();
  document.querySelectorAll("[data-speech-accent]").forEach(button => {
    const active = button.dataset.speechAccent === state.speechAccent;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    button.disabled = !supported;
  });
  const autoInput = document.getElementById("auto-pronounce");
  if (autoInput) { autoInput.checked = state.autoPronounce; autoInput.disabled = !supported; }
  show("speech-support-note", !supported);
}
function speakWordText(text) {
  return speakText(text, { accent: state.speechAccent });
}
function canSpeakCurrentStandardWord() {
  const word = currentWord();
  if (!word || !isSpeechSupported()) return false;
  return currentDirection() !== "zh-en" || state.revealed || state.quizAnswered;
}
function maybeAutoSpeak(word, contextKey) {
  if (!state.autoPronounce || !word?.word || !isSpeechSupported()) return;
  if (state.lastAutoSpokenKey === contextKey) return;
  state.lastAutoSpokenKey = contextKey;
  speakWordText(word.word);
}
function syncRatingIntervals(word) {
  const current = progressFor(word);
  const now = Date.now();
  ["hard", "mid", "easy"].forEach(rating => {
    const el = document.querySelector(`[data-rating-interval="${rating}"]`);
    if (!el) return;
    const preview = nextReviewSchedule(current, rating, now);
    el.textContent = formatIntervalLabel(preview.interval);
  });
}
function openStarLinkedWord(targetWord, targetSource, targetGroup) {
  const match = (state.data[targetSource] || []).find(entry => {
    try { return starWordKey(entry.word) === starWordKey(targetWord); } catch { return false; }
  });
  if (match && state.mode !== "quiz" && state.mode !== "spelling") {
    openLookupWord({ ...match, source: targetSource });
    return;
  }
  window.location.href = `star-map.html?group=${encodeURIComponent(targetGroup)}`;
}
function renderStarRelations(sectionId, word, visible) {
  const section = document.getElementById(sectionId);
  if (!section) return;
  if (!visible || !word || !state.starRecord?.graph) {
    section.replaceChildren();
    section.open = false;
    show(sectionId, false);
    return;
  }
  const info = linkedWordsForCard(state.starRecord.graph, word, state.data);
  if (!info.totalCount) {
    section.replaceChildren();
    section.open = false;
    show(sectionId, false);
    return;
  }
  const renderRow = item => {
    const actionLabel = item.availableInData && state.mode !== "quiz" && state.mode !== "spelling" ? "查看词条" : "去星图";
    const originNote = item.scope === "group" ? `（经 ${escapeHtml(item.selfSourceLabel)}）` : "";
    return `<button type="button" class="star-relation-item" data-star-word="${escapeHtml(item.targetWord)}" data-star-source="${escapeHtml(item.targetSource)}" data-star-group="${escapeHtml(item.targetGroupId)}"><span class="star-relation-item-main"><span class="star-relation-badge">${escapeHtml(item.typeName)}</span><span class="star-relation-word">${escapeHtml(item.targetWord)}</span><span class="star-relation-source">${escapeHtml(item.targetSourceLabel)}${originNote}</span>${item.targetMeaning ? `<span class="star-relation-meaning">${escapeHtml(item.targetMeaning)}</span>` : ""}</span><span class="star-relation-action">${actionLabel}</span></button>`;
  };
  const blocks = [];
  if (info.directLinks.length) blocks.push(`<div class="star-relation-list">${info.directLinks.map(renderRow).join("")}</div>`);
  if (info.otherSourceLinks.length) {
    blocks.push(`<p class="star-relation-group-title">同拼写其他词库的星图关联</p><div class="star-relation-list">${info.otherSourceLinks.map(renderRow).join("")}</div>`);
  }
  blocks.push(`<div class="star-relation-footer"><a class="star-relation-map-link" href="star-map.html?group=${encodeURIComponent(info.groupId)}">在星图中定位 “${escapeHtml(word.word)}” →</a></div>`);
  const wasOpen = section.open;
  section.innerHTML = `<summary>星图关联词（${info.totalCount}）</summary>${blocks.join("")}`;
  section.open = wasOpen;
  show(sectionId, true);
}
function syncTheme() {
  const isNight = state.theme === "night";
  document.documentElement.dataset.theme = state.theme;
  document.body.dataset.theme = state.theme;
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) schemeMeta.content = isNight ? "dark" : "light";
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.content = isNight ? "#141b18" : "#176b5b";
  const button = document.getElementById("theme-toggle");
  button.textContent = isNight ? "日间模式" : "夜间模式";
  button.title = isNight ? "切换日间模式" : "切换夜间模式";
}
function updateDirectionRatio(value) {
  state.directionRatio = Math.min(100, Math.max(0, Math.round(Number(value) || 0)));
  saveDirectionRatio();
  syncDirectionButtons();
  if (state.direction !== "random") return;
  syncQueueDirectionAssignments(true);
  resetCurrentDirectionCard();
  renderCard();
}
function resetCurrentDirectionCard() {
  state.revealed = false; state.quizAnswered = false; state.currentRated = false;
  if (state.lookupContext) { state.lookupContext.revealed = false; state.lookupContext.quizAnswered = false; state.lookupContext.currentRated = false; }
  if (state.mode === LOOP_REVIEW_MODE) { state.loopReviewRevealed = false; state.loopReviewQuizAnswered = false; state.loopReviewCurrentRated = false; }
}
function syncWeightControls() { document.querySelectorAll("[data-weight-library]").forEach(input => { const id = input.dataset.weightLibrary; const value = state.weights[id] ?? 25; const active = state.selected.includes(id); input.value = value; input.disabled = !active; input.closest(".weight-control")?.classList.toggle("is-disabled", !active); const output = document.getElementById(`weight-value-${id}`); if (output) output.textContent = active ? `${value}%` : "未启用"; }); document.querySelectorAll("[data-preset]").forEach(button => button.classList.toggle("active", button.dataset.preset === state.weightPreset)); const saved = Boolean(state.customWeights); const matchesSaved = saved && Object.keys(LIBRARIES).every(id => state.weights[id] === state.customWeights[id]); const saveButton = document.getElementById("save-custom-weight"); if (saveButton) saveButton.textContent = saved ? "更新自定义" : "保存自定义"; const status = document.getElementById("custom-weight-status"); if (status) status.textContent = !saved ? "手动调整仅对当前分布生效" : (state.weightPreset === "custom" && !matchesSaved ? "本次调整尚未保存，点击更新自定义" : "可随时加载已保存的自定义分布"); }
function cancelWeightAnimation() { if (state.weightAnimation) { cancelAnimationFrame(state.weightAnimation); state.weightAnimation = null; } }
function animateWeightPreset(name, target) { cancelWeightAnimation(); const start = { ...state.weights }; const startedAt = performance.now(); const duration = 520; const step = now => { const progress = Math.min(1, (now - startedAt) / duration); const eased = 1 - Math.pow(1 - progress, 3); state.weights = Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Math.round((start[id] + (target[id] - start[id]) * eased) / 5) * 5])); syncWeightControls(); if (progress < 1) state.weightAnimation = requestAnimationFrame(step); else { state.weightAnimation = null; state.weights = { ...target }; state.weightPreset = name; saveWeights(); syncWeightControls(); refreshQueue(); } }; state.weightAnimation = requestAnimationFrame(step); }
function applyWeightPreset(name) { clearLookupContext(); if (name === "custom") { if (!state.customWeights) { state.weightPreset = "custom"; syncWeightControls(); return; } animateWeightPreset("custom", state.customWeights); return; } if (!WEIGHT_PRESETS[name]) return; animateWeightPreset(name, WEIGHT_PRESETS[name]); }
function saveCurrentCustomWeights() { cancelWeightAnimation(); state.customWeights = { ...state.weights }; state.weightPreset = "custom"; saveCustomWeights(); saveWeights(); syncWeightControls(); }
function updateLibraryCounts() { document.querySelectorAll("[data-library]").forEach(input => { const count = input.closest(".library-option")?.querySelector("small"); if (count) count.textContent = (state.data[input.dataset.library] || []).length.toLocaleString(); }); }

function initialiseLoadedData() {
  saveProgress(); saveEvents(); saveQuizMistakes(); saveParentBackupIds();
  rebuildSelectedWordIndex();
  refreshBuiltInWordIndex();
  state.weightPreset = state.customWeights && Object.keys(LIBRARIES).every(id => state.weights[id] === state.customWeights[id]) ? "custom" : (matchingWeightPreset(state.weights) || "custom");
  updateLibraryCounts(); applyDailyTarget(state.dailyTarget); syncDirectionButtons(); syncSpeechControls(); syncTheme(); syncWeightControls(); setDefaultLoopReviewRange(); setDefaultSpellingDateRange(); syncLoopReviewControls();
  if (!document.getElementById("export-start").value) setDefaultExportRange();
  refreshQueue(); updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview();
}
async function loadSupplementData() {
  perfMark("supplements-start");
  const dictionaryResults = await Promise.all(Object.entries(DICT_FILES).filter(([id]) => state.data[id]).map(async ([id, file]) => {
    state.starSupplementStatuses[id] = "loading";
    try {
      const response = await fetchWithTimeout(file);
      if (!response.ok) { state.starSupplementStatuses[id] = "failed"; return null; }
      const entries = await response.json();
      if (!Array.isArray(entries)) throw new Error("补充词条格式无效");
      state.starSupplementStatuses[id] = "loaded";
      return { id, entries };
    } catch (error) {
      state.starSupplementStatuses[id] = "failed";
      console.warn(`Optional dictionary supplement unavailable: ${file}`, error);
      return null;
    }
  }));
  const mergedSupplements = await Promise.all(dictionaryResults.filter(Boolean).map(async ({ id, entries }) => ({
    id,
    entries: await dataClient.mergeLibrary(id, [...(state.data[id] || []), ...entries])
  })));
  mergedSupplements.forEach(({ id, entries }) => {
    state.data[id] = entries;
  });
  state.builtInSupplementIndexReady = true;
  starUi?.refresh();
  rebuildLoadedWordIndex();
  updateLibraryCounts();
  updateLibraryLoadStatus(true);
  updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview(); renderCard();

  await Promise.all([
    (async () => {
      try {
        const response = await fetchWithTimeout(ETYMOLOGY_FILES.cet6);
        if (response.ok) applyEtymologyEntries(await response.json());
      } catch (error) { console.warn(`Optional etymology supplement unavailable: ${ETYMOLOGY_FILES.cet6}`, error); }
    })(),
    (async () => {
      try { await loadPhonetics(); } catch (error) { console.warn("Optional phonetics unavailable", error); }
    })()
  ]);
  perfMark("supplements-end");
  perfMeasure("supplements", "supplements-start", "supplements-end");
  updateLibraryLoadStatus(true);
  renderCard();
  refreshStorageUsage();
  await syncStarMembers();
}
function rebuildLoadedWordIndex() {
  const currentKeys = state.queue.map(word => `${word.source}:${word.word}`);
  rebuildSelectedWordIndex();
  refreshBuiltInWordIndex();
  state.queue = state.queue.map((word, index) => selectedWordFor(word.word, word.source) || state.selectedWords.find(item => `${item.source}:${item.word}` === currentKeys[index]) || word);
  if (state.lookupContext) state.lookupContext.queue = state.lookupContext.queue.map(word => selectedWordFor(word.word, word.source) || word);
}
function refreshBuiltInWordIndex() {
  const ids = Object.keys(LIBRARIES).filter(id => id !== "private");
  state.builtInLibrariesReady = state.builtInSupplementIndexReady && ids.every(id => Array.isArray(state.data[id]));
  state.builtInWordSet = new Set(ids.flatMap(id => (state.data[id] || []).map(word => privateWordKey(word.word))));
  syncPrivateLibraryReadiness();
}
async function fetchWithTimeout(file) {
  const beforeWorkerControl = !navigator.serviceWorker?.controller;
  const response = await fetch(file, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  // The first page can finish loading its dictionaries before a worker takes
  // control. Preserve those responses too, without waiting for a second visit.
  if (beforeWorkerControl && response.ok && file.startsWith("data/") && "caches" in window) {
    try { await (await caches.open(RUNTIME_DATA_CACHE_NAME)).put(new URL(file, window.location.href).href, response.clone()); }
    catch (error) { console.warn(`Offline cache unavailable: ${file}`, error); }
  }
  return response;
}
function scheduleDeferred(task, delay = 1000) {
  return new Promise((resolve, reject) => {
    window.setTimeout(() => {
      const run = () => Promise.resolve().then(task).then(resolve, reject);
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: delay });
      else run();
    }, delay);
  });
}
async function loadLibrary(id) {
  if (id === "private") { state.data.private = state.privateWords; updateLibraryCounts(); return true; }
  state.libraryStatuses[id] = "loading";
  const entries = await loadBuiltInLibrary(id, fetchWithTimeout);
  if (!entries) { state.libraryStatuses[id] = "failed"; starUi?.refresh(); return false; }
  state.data[id] = entries;
  state.libraryStatuses[id] = "loaded";
  starUi?.refresh();
  updateLibraryCounts();
  return true;
}
function updateLibraryLoadStatus(supplementsLoaded = false) {
  const failed = state.failedLibraryIds;
  show("retry-load", failed.length > 0);
  if (failed.length) setStatus(`部分词库未加载：${failed.map(id => LIBRARIES[id].label).join("、")}`, false);
  else setStatus(supplementsLoaded ? "词库已就绪" : "基础词库已就绪");
}
function showLoadError() {
  updateLibraryLoadStatus(false);
  if (!state.failedLibraryIds.length) setStatus("词库暂时无法加载", false);
  setText("word", "暂时无法加载词库");
  setText("word-phonetic", "请检查网络连接");
  setText("word-source", "检查网络后可重试未加载词库");
  setText("definition", "词库文件未能加载。请检查网络后重试未加载词库，无需重新安装 PWA。");
  show("definition"); show("reveal-button", false); show("retry-load", true);
}
async function loadData() {
  perfMark("load-start");
  const primaryIds = Object.keys(LIBRARIES).filter(id => id !== "private");
  const attempted = new Set([INITIAL_LIBRARY]);
  state.failedLibraryIds = [];
  show("retry-load", false);
  setStatus("正在加载 CET6");
  const initialLoaded = await loadLibrary(INITIAL_LIBRARY);
  if (!initialLoaded) {
    const fallbackIds = primaryIds.filter(id => id !== INITIAL_LIBRARY);
    fallbackIds.forEach(id => attempted.add(id));
    await Promise.all(fallbackIds.map(loadLibrary));
  }
  if (!primaryIds.some(id => Array.isArray(state.data[id]))) {
    state.failedLibraryIds = primaryIds;
    showLoadError();
    return;
  }
  if (!initialLoaded) state.failedLibraryIds = primaryIds.filter(id => !Array.isArray(state.data[id]));
  initialiseLoadedData();
  perfMark("initial-ready");
  perfMeasure("initial-load", "load-start", "initial-ready");
  const backgroundLibraries = primaryIds.filter(id => !state.data[id] && !attempted.has(id));
  if (backgroundLibraries.length) setStatus("基础词库后台加载中");
  else updateLibraryLoadStatus(false);
  const primaryLoadPromise = scheduleDeferred(() => Promise.all(backgroundLibraries.map(loadLibrary)), 100).then(() => {
    state.failedLibraryIds = primaryIds.filter(id => !Array.isArray(state.data[id]));
    rebuildLoadedWordIndex();
    updateLibraryCounts();
    refreshQueue();
    updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview();
    updateLibraryLoadStatus(false);
  });
  primaryLoadPromise.then(() => syncStarMembers());
  state.baseLibraryLoadPromise = primaryLoadPromise;
  state.supplementLoadPromise = primaryLoadPromise.then(() => scheduleDeferred(loadSupplementData, 300)).catch(error => {
    console.warn("Optional dictionary data unavailable", error);
    state.builtInSupplementIndexReady = true;
    rebuildLoadedWordIndex();
    updateLibraryLoadStatus(true);
  });
}
async function retryFailedLibraries() {
  if (!state.failedLibraryIds.length) return loadData();
  const ids = [...state.failedLibraryIds];
  state.builtInSupplementIndexReady = false;
  show("retry-load", false);
  setStatus(`正在重试：${ids.map(id => LIBRARIES[id].label).join("、")}`);
  const results = await Promise.all(ids.map(loadLibrary));
  state.failedLibraryIds = Object.keys(LIBRARIES).filter(id => id !== "private" && !Array.isArray(state.data[id]));
  rebuildLoadedWordIndex();
  updateLibraryCounts();
  refreshQueue();
  updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview();
  if (results.some(Boolean)) {
    state.supplementLoadPromise = loadSupplementData().catch(error => {
      console.warn("Optional dictionary data unavailable", error);
      state.builtInSupplementIndexReady = true;
      rebuildLoadedWordIndex();
      updateLibraryLoadStatus(true);
    });
  } else {
    state.builtInSupplementIndexReady = true;
    rebuildLoadedWordIndex();
    updateLibraryLoadStatus(true);
  }
}
async function loadPhonetics() {
  await Promise.all(Object.entries(PHONETIC_FILES).map(async ([id, file]) => {
    state.phonetics[id] = {};
    try {
      const response = await fetchWithTimeout(file);
      if (!response.ok) return;
      const lines = (await response.text()).split(/\r?\n/);
      lines.forEach(line => {
        if (!line.trim()) return;
        try {
          const entry = JSON.parse(line);
          if (entry.word) {
            const existing = state.phonetics[id][entry.word] || { us: [], uk: [] };
            const split = value => String(value || "").split(/[;；]/).map(item => item.trim()).filter(Boolean);
            existing.us = uniqueBy([...existing.us, ...split(entry.us)], item => item);
            existing.uk = uniqueBy([...existing.uk, ...split(entry.uk)], item => item);
            state.phonetics[id][entry.word] = existing;
            const key = String(entry.word).trim().toLowerCase();
            if (!state.phoneticsByKey[key]) state.phoneticsByKey[key] = existing;
          }
        } catch { /* Optional phonetic rows can be skipped safely. */ }
      });
    } catch { /* Missing optional phonetic files do not block startup. */ }
  }));
}
function refreshQueue() {
  if (state.lookupContext || starUi?.isActive()) return;
  if (state.mode === LOOP_REVIEW_MODE) { restoreLoopReviewSession(); return; }
  if (state.mode === "spelling") { refreshSpellingQueue(); return; }
  const words = allSelectedWords(); const due = words.filter(w => progressFor(w).due && progressFor(w).due <= Date.now());
  const eligible = state.mode === "review" ? due : words.filter(w => !progressFor(w).last || progressFor(w).last !== todayKey());
  state.queue = weightedSample(eligible, state.dailyTarget);
  if (!state.queue.length && state.mode !== "review") state.queue = weightedSample(words, state.dailyTarget);
  state.queueDirections = queueDirectionList(state.queue);
  state.position = 0; state.revealed = false; state.quizAnswered = false; state.currentRated = false; renderCard();
}
function continueLearning() { if (state.mode !== "learn" || state.lookupContext) return; refreshQueue(); centerStudyPanelAfterChange(); }
// Keep the main text inside a readable viewport range without clipping long entries.
const CARD_FONT_BOUNDS = { word: { min: 34, max: 62 }, prompt: { min: 18, max: 26 }, definition: { min: 16, max: 22 } };
let cardFitFrame = null;
function fitCardText(element, bounds, maxHeight) {
  if (!element || element.classList.contains("is-hidden") || !element.clientWidth) return;
  element.style.fontSize = "";
  const cssSize = Number.parseFloat(getComputedStyle(element).fontSize);
  let size = Math.min(bounds.max, Number.isFinite(cssSize) ? cssSize : bounds.max);
  element.style.fontSize = `${size}px`;
  while (size > bounds.min && element.scrollHeight > maxHeight) { size -= 1; element.style.fontSize = `${size}px`; }
  element.style.fontSize = `${size}px`;
}
function fitStudyCard() {
  cardFitFrame = null;
  const card = document.getElementById("study-card");
  const word = document.getElementById("word");
  if (!card || !word || card.classList.contains("is-hidden")) return;
  const cardTop = Math.max(0, card.getBoundingClientRect().top);
  const viewportBudget = Math.max(360, window.innerHeight - cardTop - 34);
  const wordBounds = currentDirection() === "zh-en" || word.classList.contains("meaning-prompt") ? CARD_FONT_BOUNDS.prompt : CARD_FONT_BOUNDS.word;
  fitCardText(word, wordBounds, Math.max(112, Math.min(260, viewportBudget * .32)));
  fitCardText(document.getElementById("definition"), CARD_FONT_BOUNDS.definition, Math.max(108, Math.min(230, viewportBudget * .28)));
}
function scheduleCardFit() { if (cardFitFrame == null) cardFitFrame = requestAnimationFrame(fitStudyCard); }
function renderCardSection(id, label, content) {
  const section = document.getElementById(id);
  section.innerHTML = content ? `<summary>${label}</summary>${content}` : "";
  section.open = false;
}
function renderCard() {
  if (state.mode === "spelling") { renderSpellingCard(); return; }
  show("spelling-controls", false);
  show("continue-spelling", false);
  const word = currentWord(); const total = state.queue.length; const progress = state.mode === LOOP_REVIEW_MODE ? (total ? `${state.loopReviewReviewedCount + 1} / ${total}` : "0 / 0") : state.mode === "review" ? (total ? `${Math.min(state.position + 1, total)} / ${total}` : "0 / 0") : `${todayLearnedCount()} / ${state.dailyTarget}`;
  setText("queue-label", state.lookupContext ? "查阅词条" : state.mode === "review" ? "到期复习" : state.mode === LOOP_REVIEW_MODE ? "循环训练" : state.mode === "quiz" ? "四选一测验" : "今日队列"); setText("queue-count", progress); show("lookup-return", Boolean(state.lookupContext));
  if (!word) { show("study-card", false); show("quiz-options", false); show("empty-state"); show("continue-learning", !state.lookupContext && state.mode === "learn"); setText("empty-title", state.lookupContext ? "词条查阅结束" : state.mode === LOOP_REVIEW_MODE ? "没有可循环复习的词" : "这一轮完成了"); setText("empty-description", state.lookupContext ? "返回刚才的学习队列继续学习。" : state.mode === LOOP_REVIEW_MODE ? "所选时间段没有标记为“模糊”或“不认识”的单词，请调整时间范围。" : "换一个词库范围，或进入复习模式继续巩固。"); return; }
  setText("empty-title", "这一轮完成了"); setText("empty-description", "换一个词库范围，或进入复习模式继续巩固。");
  show("continue-learning", false);
  show("standard-card-content"); show("spelling-card-content", false);
  const direction = currentDirection();
  const canSpeak = isSpeechSupported() && (direction !== "zh-en" || state.revealed || state.quizAnswered);
  show("study-panel"); show("study-card"); show("empty-state", false); const card = document.getElementById("study-card"); card.classList.toggle("word-transition", state.animateCard); state.animateCard = false; const prompt = document.getElementById("word"); prompt.classList.toggle("meaning-prompt", direction === "zh-en" && !state.revealed); setText("word", direction === "zh-en" ? (meanings(word).join("；") || "暂无释义") : word.word); setText("word-phonetic", direction === "zh-en" && !state.revealed ? "" : phoneticFor(word)); show("speak-word-button", canSpeak); setText("word-source", directionLabel()); setText("word-level", LIBRARIES[word.source].label); setText("word-index", String(state.position + 1).padStart(2, "0"));
  setText("answer-hint", ""); document.getElementById("answer-hint").classList.remove("is-correct", "is-wrong"); show("answer-hint", false);
  const definition = document.getElementById("definition"); definition.innerHTML = direction === "zh-en" ? `<span>${escapeHtml(word.word)}</span>` : meanings(word).map(m => `<span>${escapeHtml(m)}</span>`).join(" · "); definition.classList.toggle("direction-en-zh", direction === "en-zh"); definition.classList.toggle("direction-zh-en", direction === "zh-en"); definition.classList.toggle("is-revealed", state.revealed);
  const phrases = (word.phrases || []).slice(0, 5); const phraseBlock = phrases.map(p => `<div><strong>${escapeHtml(p.phrase)}</strong>${escapeHtml(p.translation)}</div>`).join(""); renderCardSection("phrases", "常用短语", phraseBlock);
  const speechAvailable = isSpeechSupported();
  const sentenceSpeakButton = text => speechAvailable ? `<button type="button" class="sentence-speak-button" data-speak-text="${escapeHtml(text)}" aria-label="朗读例句" title="朗读例句">🔊</button>` : "";
  const sentences = (word.sentences || []).slice(0, 3); const examSentences = (word.examSentences || []).slice(0, 2); const sentenceBlock = [...sentences.map(item => `<div><strong>例句</strong><div class="sentence-row-body"><div class="sentence-row-text">${escapeHtml(item.sentence)}</div>${sentenceSpeakButton(item.sentence)}</div>${item.translation ? `<span>${escapeHtml(item.translation)}</span>` : ""}</div>`), ...examSentences.map(item => `<div><strong>真题</strong><div class="sentence-row-body"><div class="sentence-row-text">${escapeHtml(item.sentence)}</div>${sentenceSpeakButton(item.sentence)}</div>${item.source ? `<span>${escapeHtml(item.source)}</span>` : ""}</div>`)]; renderCardSection("sentences", "例句与真题", sentenceBlock.join(""));
  const sharedEtymology = sharedEtymologyFor(word, state.etymologyEntries);
  const etymologyText = String(sharedEtymology.etymology?.summary || "").trim(); const morphemes = sharedEtymology.morphemes; const etymologyBlock = [etymologyText ? `<div class="etymology-section"><strong>词源</strong><p>${escapeHtml(etymologyText)}</p></div>` : "", morphemes.length ? `<div class="etymology-section"><strong>词根词缀</strong><div class="morpheme-list">${morphemes.map(item => `<span><b>${escapeHtml(item.form)}</b><small>${escapeHtml(item.meaning)}</small></span>`).join("")}</div></div>` : ""].join(""); renderCardSection("etymology", "词源与词根词缀", etymologyBlock);
  renderStarRelations("star-relations", word, state.revealed || (state.mode === "quiz" && state.quizAnswered));
  syncRatingIntervals(word);
  show("definition", state.revealed); show("phrases", state.revealed && phrases.length); show("sentences", state.revealed && sentenceBlock.length); show("etymology", state.revealed && Boolean(etymologyBlock)); show("reveal-button", !state.revealed); show("rating-actions", state.revealed && state.mode !== "quiz"); show("quiz-options", state.mode === "quiz");
  if (state.mode === "quiz") renderQuiz(word); else document.getElementById("quiz-options").replaceChildren();
  if (canSpeak) maybeAutoSpeak(word, `${state.mode}:${state.position}:${word.source}:${word.word}:${direction === "zh-en" ? "revealed" : "prompt"}`);
  scheduleCardFit();
}
function phoneticFor(word) { const key = String(word.word || "").trim().toLowerCase(); const phonetic = word.phonetics && (word.phonetics.us || word.phonetics.uk) ? word.phonetics : (state.phonetics[word.source]?.[word.word] || state.phoneticsByKey[key]); const values = value => (Array.isArray(value) ? value : String(value || "").split(/[;；]/)).map(item => item.trim()).filter(Boolean); const us = values(phonetic?.us); const uk = values(phonetic?.uk); if (!us.length && !uk.length) return "音标暂无"; return [us.length && `US ${us.map(value => `/${value}/`).join(" ")}`, uk.length && `UK ${uk.map(value => `/${value}/`).join(" ")}`].filter(Boolean).join(" · "); }
function renderQuiz(answer) {
  const direction = currentDirection();
  setText("word", direction === "zh-en" ? (meanings(answer).join("；") || "暂无释义") : answer.word); setText("word-source", directionLabel()); const pool = allSelectedWords().filter(item => item.word !== answer.word); const options = shuffle([answer, ...shuffle(pool).slice(0, 3)]); document.getElementById("quiz-options").innerHTML = options.map((option, index) => `<button class="quiz-option" data-answer="${escapeHtml(option.word)}"><b>${String.fromCharCode(65 + index)}</b>&nbsp; ${escapeHtml(direction === "zh-en" ? option.word : (meanings(option).join("；") || ""))}</button>`).join("");
  document.querySelectorAll(".quiz-option").forEach(button => button.addEventListener("click", () => answerQuiz(button, answer)));
}
function answerQuiz(button, answer) { if (state.quizAnswered) return; state.quizAnswered = true; const correct = button.dataset.answer === answer.word; document.querySelectorAll(".quiz-option").forEach(item => { if (item.dataset.answer === answer.word) item.classList.add("correct"); }); if (!correct) { button.classList.add("wrong"); recordQuizMistake(answer); } markProgress(answer, correct ? "easy" : "hard"); const correctAnswer = currentDirection() === "zh-en" ? answer.word : meanings(answer).join("；"); const hint = document.getElementById("answer-hint"); hint.classList.remove("is-correct", "is-wrong"); hint.classList.add(correct ? "is-correct" : "is-wrong"); setText("answer-hint", correct ? "回答正确，即将进入下一题" : `正确答案：${correctAnswer}，即将进入下一题`); show("answer-hint"); show("speak-word-button", isSpeechSupported()); renderStarRelations("star-relations", answer, true); if (currentDirection() === "zh-en") maybeAutoSpeak(answer, `quiz:${state.position}:${answer.source}:${answer.word}:answered`); schedulePostRatingRefresh(); state.quizAdvanceTimer = setTimeout(() => { state.quizAdvanceTimer = null; if (state.quizAnswered) next(); }, 900); }
function centerStudyPanel() { document.getElementById("study-panel")?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }); }
function centerSearchResults() { document.querySelector(".lookup-section")?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }); }
function centerStudyPanelAfterChange() { requestAnimationFrame(() => { centerStudyPanel(); scheduleCardFit(); window.setTimeout(scheduleCardFit, 360); }); }
function next() {
  stopSpeech();
  state.lastAutoSpokenKey = "";
  if (state.quizAdvanceTimer) { clearTimeout(state.quizAdvanceTimer); state.quizAdvanceTimer = null; }
  if (state.mode !== "quiz" && currentWord() && !state.currentRated) {
    setText("answer-hint", "请先选择掌握程度（不认识 / 模糊 / 认识）"); show("answer-hint"); return;
  }
  if (state.lookupContext && state.mode === "learn" && currentWord() && state.currentRated) { returnToLearningQueue(); return; }
  if (state.mode === LOOP_REVIEW_MODE) {
    state.loopReviewReviewedCount += 1;
    if (state.position < state.queue.length - 1) state.position += 1;
    else {
      state.queue = shuffle(state.loopReviewWords);
      state.queueDirections = queueDirectionList(state.queue);
      state.position = 0;
    }
    state.loopReviewQueue = state.queue;
    state.loopReviewQueueDirections = [...state.queueDirections];
    state.loopReviewPosition = state.position;
    state.revealed = false; state.quizAnswered = false; state.currentRated = false;
    state.loopReviewRevealed = false; state.loopReviewQuizAnswered = false; state.loopReviewCurrentRated = false;
    state.animateCard = true;
    renderCard(); centerStudyPanelAfterChange();
    return;
  }
  if (state.position < state.queue.length - 1) {
    state.position += 1;
    state.revealed = false; state.quizAnswered = false; state.currentRated = false;
    state.animateCard = true;
    renderCard();
    if (state.mode === "spelling") document.getElementById("spelling-input").focus();
    centerStudyPanelAfterChange();
  } else {
    state.queue = []; state.queueDirections = []; renderCard();
  }
}
function reveal() { state.revealed = true; renderCard(); const definition = document.getElementById("definition"); definition.classList.remove("definition-flash"); requestAnimationFrame(() => { definition.classList.add("definition-flash"); centerStudyPanel(); scheduleCardFit(); window.setTimeout(scheduleCardFit, 360); }); }
function updateStats() { const words = allSelectedWords(); const entries = Object.values(state.progress); const now = Date.now(); const due = words.filter(w => { const progress = progressFor(w); return progress?.due && progress.due <= now; }).length; const learned = todayLearnedCount(); const scored = entries.reduce((sum, p) => sum + p.correct + p.wrong, 0); const correct = entries.reduce((sum, p) => sum + p.correct, 0); setText("stat-learned", learned); setText("stat-due", due); setText("stat-accuracy", scored ? `${Math.round(correct / scored * 100)}%` : "0%"); setText("stat-total", words.length.toLocaleString()); const today = Math.min(learned, state.dailyTarget); setText("daily-count", today); setText("daily-target-label", state.dailyTarget); document.getElementById("daily-progress").style.width = `${Math.min(learned / state.dailyTarget * 100, 100)}%`; }
function escapeHtml(value) { return String(value).replace(/[&<>\"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\\": "&#92;", '"': "&quot;" }[char])); }

const dateTimeUI = createDateTimeDialogUI({
  state,
  setText,
  markLoopReviewRangeTouched,
  refreshQueue
});
const { syncDateTimeDisplays, setDefaultLoopReviewRange, setDefaultSpellingDateRange, spellingDateRange } = dateTimeUI;

const timelineUI = createTimelineUI({
  state,
  exportPageSize: EXPORT_PAGE_SIZE,
  exportRatings: EXPORT_RATINGS,
  selectedWordFor,
  meanings,
  escapeHtml,
  setText,
  setStatus,
  todayKey,
  syncDateTimeDisplays,
  syncExportEndToNow
});
const { setDefaultExportRange, renderExportPreview } = timelineUI;

const spellingUI = createSpellingUI({
  state,
  show,
  setText,
  escapeHtml,
  meanings,
  currentWord,
  progressFor,
  todayKey,
  weightedSample,
  allSelectedWords,
  allVocabularyWords,
  setDefaultSpellingDateRange,
  spellingDateRange,
  markProgress,
  schedulePostRatingRefresh,
  renderCard,
  renderStarRelations,
  maybeAutoSpeak,
  scheduleCardFit,
  refreshQueue,
  next,
  centerStudyPanelAfterChange
});
const { refreshSpellingQueue, spellingAttemptFor, renderSpellingCard, handleSpellingKeydown } = spellingUI;

const privateLibraryUI = createPrivateLibraryUI({
  state,
  PRIVATE_WORDS_KEY,
  STAR_PRIVATE_JOURNAL_KEY,
  setText,
  show,
  escapeHtml,
  withDataWriteLock,
  requireStarStore,
  getStarStore: () => starStore,
  getStarUi: () => starUi,
  recoverStarPrivateEdit,
  blockRestore(message) { restoreBlocked = true; document.body.inert = true; alert(message); },
  loadLibrary,
  loadSupplementData,
  rebuildSelectedWordIndex,
  rebuildLoadedWordIndex,
  updateLibraryCounts,
  refreshQueue,
  updateStats,
  renderResults,
  renderQuizMistakes,
  renderExportPreview,
  syncWeightControls
});
const { syncPrivateLibraryReadiness, renderPrivateWordList, openPrivateLibrary } = privateLibraryUI;

const backupUI = createBackupUI({
  state,
  keys: {
    STORAGE_KEY,
    EVENTS_KEY,
    QUIZ_MISTAKES_KEY,
    LINEAGE_KEY,
    PRIVATE_WORDS_KEY,
    TARGET_KEY,
    DIRECTION_KEY,
    DIRECTION_RATIO_KEY,
    SPEECH_ACCENT_KEY,
    AUTO_PRONOUNCE_KEY,
    THEME_KEY,
    WEIGHTS_KEY,
    CUSTOM_WEIGHTS_KEY,
    RESTORE_JOURNAL_KEY,
    STAR_PRIVATE_JOURNAL_KEY
  },
  backupStorageKeys,
  makeId,
  todayKey,
  setText,
  modeTitle,
  withDataWriteLock,
  requireStarStore,
  getStarStore: () => starStore,
  getStarUi: () => starUi,
  getLearningStore: () => learningStore,
  isStorageOverflowed: () => storageOverflowed,
  clearStorageOverflow() { storageOverflowed = false; try { localStorage.removeItem(STORAGE_MODE_KEY); } catch { /* ignore */ } },
  isBackupBusy: () => backupOperationBusy,
  beginBackupOperation,
  endBackupOperation,
  writeRestorableEntries,
  blockRestore(message) { restoreBlocked = true; document.body.inert = true; alert(message); },
  loadProgress,
  loadEvents,
  saveProgress,
  saveEvents,
  saveQuizMistakes,
  saveParentBackupIds,
  clearLookupContext,
  rebuildSelectedWordIndex,
  updateLibraryCounts,
  renderPrivateWordList,
  applyDailyTarget,
  syncDirectionButtons,
  syncSpeechControls,
  syncTheme,
  syncWeightControls,
  syncLoopReviewControls,
  setDefaultLoopReviewRange,
  applyLoopReviewRange,
  refreshQueue,
  updateStats,
  renderResults,
  renderQuizMistakes,
  renderExportPreview,
  broadcastSnapshotChanged() { syncChannel?.postMessage({ type: "snapshot-changed", tabId: TAB_ID }); }
});
const { setDataBackupStatus } = backupUI;

document.querySelectorAll("[data-library]").forEach(input => input.addEventListener("change", () => {
  clearLookupContext();
  state.selected = [...document.querySelectorAll("[data-library]:checked")].map(item => item.dataset.library);
  syncWeightControls();
  if (libraryToggleFrame !== null) cancelAnimationFrame(libraryToggleFrame);
  libraryToggleFrame = requestAnimationFrame(() => {
    libraryToggleFrame = null;
    rebuildSelectedWordIndex();
    refreshQueue();
    updateStats();
    renderResults();
    renderQuizMistakes();
  });
}));
document.querySelectorAll("[data-weight-library]").forEach(input => input.addEventListener("input", event => { cancelWeightAnimation(); state.weights[event.target.dataset.weightLibrary] = Number(event.target.value); state.weightPreset = "custom"; syncWeightControls(); }));
document.querySelectorAll("[data-weight-library]").forEach(input => input.addEventListener("change", () => { clearLookupContext(); refreshQueue(); }));
document.querySelectorAll("[data-preset]").forEach(button => button.addEventListener("click", () => applyWeightPreset(button.dataset.preset)));
document.getElementById("save-custom-weight").addEventListener("click", saveCurrentCustomWeights);
document.querySelectorAll("[data-mode]").forEach(button => button.addEventListener("click", () => { stopSpeech(); state.lastAutoSpokenKey = ""; const nextMode = button.dataset.mode; clearLookupContext(); if (state.mode === LOOP_REVIEW_MODE && nextMode !== LOOP_REVIEW_MODE) saveLoopReviewSession(); document.querySelectorAll("[data-mode]").forEach(item => item.classList.remove("active")); button.classList.add("active"); state.mode = nextMode; setText("mode-title", modeTitle(state.mode)); syncLoopReviewControls(); if (state.mode === LOOP_REVIEW_MODE) { if (!restoreLoopReviewSession()) applyLoopReviewRange(); } else refreshQueue(); }));
document.querySelectorAll("[data-speech-accent]").forEach(button => button.addEventListener("click", () => {
  state.speechAccent = normalizeSpeechAccent(button.dataset.speechAccent);
  saveSpeechAccent();
  syncSpeechControls();
  if (state.mode === "spelling" && currentWord()) speakWordText(currentWord().word);
  else if (canSpeakCurrentStandardWord()) speakWordText(currentWord().word);
}));
document.getElementById("auto-pronounce").addEventListener("change", event => {
  state.autoPronounce = event.target.checked;
  saveAutoPronounce();
  syncSpeechControls();
});
document.getElementById("speak-word-button").addEventListener("click", () => {
  if (canSpeakCurrentStandardWord()) speakWordText(currentWord().word);
});
document.getElementById("speak-spelling-button").addEventListener("click", () => {
  const word = currentWord();
  if (word) speakWordText(word.word);
});
document.getElementById("sentences").addEventListener("click", event => {
  const button = event.target.closest(".sentence-speak-button");
  if (!button) return;
  event.preventDefault();
  event.stopPropagation();
  speakWordText(button.dataset.speakText || "");
});
for (const sectionId of ["star-relations", "spelling-star-relations"]) {
  document.getElementById(sectionId)?.addEventListener("click", event => {
    const button = event.target.closest(".star-relation-item");
    if (!button) return;
    openStarLinkedWord(button.dataset.starWord, button.dataset.starSource, button.dataset.starGroup);
  });
}
document.querySelectorAll("[data-direction]").forEach(button => button.addEventListener("click", () => {
  state.direction = button.dataset.direction;
  saveDirection();
  syncDirectionButtons();
  syncQueueDirectionAssignments();
  resetCurrentDirectionCard();
  renderCard();
}));
document.getElementById("direction-ratio").addEventListener("input", event => {
  const ratio = Math.min(100, Math.max(0, Number(event.target.value) || 0));
  setText("direction-zh-ratio", `${ratio}%`);
  setText("direction-en-ratio", `${100 - ratio}%`);
});
document.getElementById("direction-ratio").addEventListener("change", event => updateDirectionRatio(event.target.value));
function commitDailyTarget(event) { clearLookupContext(); applyDailyTarget(event.target.value); refreshQueue(); updateStats(); }
document.getElementById("daily-target").addEventListener("change", commitDailyTarget); document.getElementById("daily-target").addEventListener("blur", commitDailyTarget);
document.getElementById("start-loop-review").addEventListener("click", applyLoopReviewRange);
function markLoopReviewRangeTouched() { state.loopReviewRangeTouched = true; setText("loop-review-status", "时间范围已修改，请点击“确定时间范围并开始”。"); }
document.getElementById("theme-toggle").addEventListener("click", () => { state.theme = state.theme === "night" ? "day" : "night"; saveTheme(); syncTheme(); });
window.addEventListener("storage", event => {
  if (event.key !== "elp-theme-v1") return;
  state.theme = event.newValue === "night" ? "night" : "day";
  syncTheme();
});
if (typeof HTMLDialogElement !== "undefined" && !("closedBy" in HTMLDialogElement.prototype)) {
  const isOutsideDialog = (event, dialog) => {
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", event => { pressedOutside = isOutsideDialog(event, dialog); });
    dialog.addEventListener("pointerup", event => { if (pressedOutside && isOutsideDialog(event, dialog)) dialog.close(); });
  }
}
document.getElementById("reveal-button").addEventListener("click", reveal); document.getElementById("retry-load").addEventListener("click", retryFailedLibraries); document.getElementById("return-to-learning").addEventListener("click", returnToLearningQueue); document.querySelectorAll("[data-rating]").forEach(button => button.addEventListener("click", () => { markProgress(currentWord(), button.dataset.rating); next(); schedulePostRatingRefresh(); }));
document.getElementById("continue-learning").addEventListener("click", continueLearning);
document.getElementById("word-search-form").addEventListener("submit", event => { event.preventDefault(); centerSearchResults(); }); document.querySelectorAll("[data-search-logic]").forEach(button => button.addEventListener("click", () => { state.searchLogic = button.dataset.searchLogic === "any" ? "any" : "all"; state.searchPage = 1; syncSearchLogicControls(); renderResults(); }));
document.addEventListener("keydown", event => {
  if (restoreBlocked) { event.preventDefault(); return; }
  if (document.querySelector("dialog[open]")) return;
  if (state.mode === "spelling") { handleSpellingKeydown(event); return; }
  if (event.target.matches("input, textarea, select")) return;
  if (event.code === "Space") { event.preventDefault(); if (!state.revealed) reveal(); }
  if (event.key === "Enter" && state.revealed) next();
  if (!event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === "r" && canSpeakCurrentStandardWord()) { event.preventDefault(); speakWordText(currentWord().word); }
  if (state.revealed && state.mode !== "quiz" && ["1", "2", "3"].includes(event.key)) { markProgress(currentWord(), ({ "1": "hard", "2": "mid", "3": "easy" })[event.key]); next(); schedulePostRatingRefresh(); }
});
window.addEventListener("resize", scheduleCardFit);
function syncSearchPagination(totalPages) { const visible = totalPages > 1; show("search-pagination", visible); setText("search-page-info", totalPages ? `第 ${state.searchPage} / ${totalPages} 页` : ""); const previous = document.getElementById("search-prev"); const nextButton = document.getElementById("search-next"); if (previous) previous.disabled = !visible || state.searchPage <= 1; if (nextButton) nextButton.disabled = !visible || state.searchPage >= totalPages; }
function setSearchPage(page) { window.clearTimeout(searchRenderTimer); state.searchPage = Math.max(1, Math.round(Number(page) || 1)); renderResults(); }
async function renderResults() {
  const list = document.getElementById("result-list");
  const query = normalizeSearchText(state.search);
  const requestSeq = ++searchRequestSeq;
  if (!query) {
    list.classList.remove("has-search-slots");
    list.innerHTML = "<div class='result-row'><span class='result-meaning'>输入英文单词、中文释义或短语开始查找</span></div>";
    setText("result-count", "");
    syncSearchPagination(0);
    return;
  }
  const pageStart = (state.searchPage - 1) * SEARCH_PAGE_SIZE;
  const response = await dataClient.search({
    query,
    selected: state.selected,
    offset: pageStart,
    limit: SEARCH_PAGE_SIZE,
    exact: state.searchExact,
    logic: state.searchLogic,
    dataByLibrary: state.data
  });
  if (requestSeq !== searchRequestSeq) return;
  const total = response.total;
  const totalPages = Math.ceil(total / SEARCH_PAGE_SIZE);
  state.searchPage = totalPages ? Math.min(state.searchPage, totalPages) : 1;
  if (pageStart >= total && state.searchPage !== 1) return renderResults();
  const pageHits = (response.pageHits || []).map(hit => {
    const word = selectedWordFor(hit.word, hit.source);
    return word ? { word, sources: hit.sources || [] } : null;
  }).filter(Boolean);
  setText("result-count", total + " 条");
  syncSearchPagination(totalPages);
  const reserveSlots = totalPages > 1 && pageHits.length;
  list.classList.toggle("has-search-slots", Boolean(reserveSlots));
  const header = "<div class='result-header'><span>词条</span><span>释义</span><span>命中来源</span><span>词库</span></div>";
  const rows = pageHits.map(({ word, sources }) => {
    const sourceItems = sources.slice(0, 2).map(item => {
      const title = `${item.type}：${item.display}`;
      return "<span class='result-origin-item' title=\"" + escapeHtml(title) + "\"><strong>" + escapeHtml(item.type) + "</strong><span>：" + escapeHtml(item.display) + "</span></span>";
    }).join("");
    const extraSources = sources.length > 2 ? `<span class='result-origin-more'>另有 ${sources.length - 2} 处</span>` : "";
    return "<button class='result-row' data-word='" + escapeHtml(word.word) + "' data-source='" + escapeHtml(word.source) + "'><span class='result-word'>" + escapeHtml(word.word) + "</span><span class='result-meaning'>" + escapeHtml(meanings(word).join("；")) + "</span><span class='result-origin'>" + sourceItems + extraSources + "</span><span class='result-source'>" + LIBRARIES[word.source].label + "</span></button>";
  });
  const placeholders = reserveSlots ? Array.from({ length: SEARCH_PAGE_SIZE - pageHits.length }, () => "<div class='result-row result-row-placeholder' aria-hidden='true'></div>") : [];
  list.innerHTML = rows.length ? [header, ...rows, ...placeholders].join("") : "<div class='result-row'><span class='result-meaning'>没有找到匹配词条</span></div>";
  list.querySelectorAll("button").forEach(button => button.addEventListener("click", () => {
    const match = selectedWordFor(button.dataset.word, button.dataset.source);
    if (match) openLookupWord(match);
  }));
}
let searchRenderTimer = 0;
function scheduleSearchRender() {
  window.clearTimeout(searchRenderTimer);
  searchRenderTimer = window.setTimeout(renderResults, 140);
}
const searchInput = document.getElementById("search-input");
searchInput.addEventListener("input", event => {
  state.search = event.target.value;
  state.searchPage = 1;
  if (!event.isComposing) scheduleSearchRender();
});
searchInput.addEventListener("compositionend", event => {
  state.search = event.target.value;
  state.searchPage = 1;
  scheduleSearchRender();
});
document.getElementById("search-prev").addEventListener("click", () => setSearchPage(state.searchPage - 1)); document.getElementById("search-next").addEventListener("click", () => setSearchPage(state.searchPage + 1));
document.getElementById("search-exact").addEventListener("change", event => { window.clearTimeout(searchRenderTimer); state.searchExact = event.target.checked; state.searchPage = 1; renderResults(); });

async function syncStarMembers() {
  if (!starStore || !state.starRecord || starUi?.isActive() || restoreBlocked) return;
  try {
    await withDataWriteLock(async () => {
      if (localStorage.getItem(RESTORE_JOURNAL_KEY) || localStorage.getItem(STAR_PRIVATE_JOURNAL_KEY)) throw new Error("上次保存尚未恢复，请重新打开页面。");
      const current = await starStore.read();
      const graph = refreshStarMapMembers(current.graph, state.data, state.libraryStatuses);
      if (JSON.stringify(graph) !== JSON.stringify(current.graph)) state.starRecord = await starStore.commit(current.headRevisionId, () => graph, { details: { kind: "members" } });
      else state.starRecord = current;
      starUi?.summary(state.starRecord);
    });
  } catch (error) { setText("star-backup-status", error.message || "星图成员暂未更新，已有关系保留。"); }
}

function requireStarStore() {
  if (restoreBlocked || localStorage.getItem(RESTORE_JOURNAL_KEY)) throw new Error("数据恢复未完成，请重新打开页面。");
  if (!starStore || !state.starRecord) throw new Error(state.starError || "星图数据库不可用。");
  if (!navigator.locks?.request) throw new Error("此浏览器不支持安全的跨页面保存，请使用新版 Edge 或 Chrome。");
}
function readStarPrivateJournal() {
  const raw = localStorage.getItem(STAR_PRIVATE_JOURNAL_KEY);
  if (!raw) return null;
  const saved = JSON.parse(raw);
  if (!saved || saved.version !== 1 || typeof saved.revisionId !== "string" || !saved.revisionId
    || saved.before !== null && typeof saved.before !== "string" || typeof saved.after !== "string"
    || !Array.isArray(JSON.parse(saved.after))) throw new Error("自建词与星图的恢复记录已损坏，请保留备份并停止操作。");
  return saved;
}
function recoverStarPrivateEdit(committed) {
  const saved = readStarPrivateJournal(); if (!saved) return;
  const value = committed ? saved.after : saved.before;
  if (value === null) localStorage.removeItem(PRIVATE_WORDS_KEY);
  else localStorage.setItem(PRIVATE_WORDS_KEY, value);
  localStorage.removeItem(STAR_PRIVATE_JOURNAL_KEY);
}
function starCurrentContext() {
  if (localStorage.getItem(PRIVATE_WORDS_KEY) !== state.privateStorageRaw) return { reason: "自建词库已在其他页面更新，请重新打开页面后再建立链接。" };
  const word = currentWord();
  if (state.mode === "spelling" && word && !spellingAttemptFor(word).locked) return { reason: "请先完成拼写或主动揭示答案，再建立链接。" };
  if (word && currentDirection() === "zh-en" && !state.revealed && !state.quizAnswered && state.mode !== "spelling") return { reason: "请先揭晓答案，再建立链接。" };
  return { word };
}
async function initialiseStarLinking() {
  starUi = createStarLinkUI({
    vocabulary: () => ({ data: state.data, statuses: state.libraryStatuses, supplements: state.starSupplementStatuses }),
    record: () => state.starRecord,
    current: starCurrentContext,
    async read() { requireStarStore(); state.starRecord = await starStore.read(); starUi.summary(state.starRecord); return state.starRecord; },
    async commit(expectedHead, update) {
      return withDataWriteLock(async () => {
        requireStarStore();
        if (localStorage.getItem(STAR_PRIVATE_JOURNAL_KEY)) throw new Error("上次自建词保存尚未恢复，请重新打开页面。");
        if (localStorage.getItem(PRIVATE_WORDS_KEY) !== state.privateStorageRaw) throw new Error("自建词库已在其他页面更新，请重新打开页面后重试。");
        const next = await starStore.commit(expectedHead, update, { details: { kind: "link" } });
        state.starRecord = next; return next;
      });
    },
    async retry() {
      if (state.baseLibraryLoadPromise) await state.baseLibraryLoadPromise;
      const ids = Object.keys(LIBRARIES).filter(id => id !== "private" && state.libraryStatuses[id] !== "loaded");
      await Promise.all(ids.map(loadLibrary));
      if (state.supplementLoadPromise) await state.supplementLoadPromise;
      if (Object.values(state.starSupplementStatuses).some(status => status !== "loaded")) await loadSupplementData();
      rebuildLoadedWordIndex();
      state.failedLibraryIds = ids.filter(id => state.libraryStatuses[id] !== "loaded"); updateLibraryLoadStatus(false);
    },
    createPrivate(spelling) {
      openPrivateLibrary(); document.getElementById("private-word").value = spelling;
      document.getElementById("private-meaning").focus();
    },
    pause() { pausedStarQuiz = !!state.quizAdvanceTimer; if (state.quizAdvanceTimer) { clearTimeout(state.quizAdvanceTimer); state.quizAdvanceTimer = null; } },
    resume() { if (pausedStarQuiz && state.quizAnswered) state.quizAdvanceTimer = setTimeout(() => { state.quizAdvanceTimer = null; next(); }, 900); pausedStarQuiz = false; },
    async backup() { requireStarStore(); return starStore.backup(); },
    async restore(expectedHead, payload) {
      return withDataWriteLock(async () => {
        requireStarStore(); const next = await starStore.restore(expectedHead, payload); state.starRecord = next; return next;
      });
    },
    download(payload, filename) {
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" }));
      const link = document.createElement("a"); link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
    },
    onChanged(nextRecord) {
      state.starRecord = nextRecord;
      if (currentWord()) renderCard();
    }
  });
  document.getElementById("private-library-dialog").addEventListener("close", () => starUi.cancelPrivate());
  try {
    await withDataWriteLock(async () => {
      starStore = await openStarMapStore();
      await recoverUnifiedRestore(starStore);
      const journal = readStarPrivateJournal();
      if (journal) recoverStarPrivateEdit(await starStore.hasRevision(journal.revisionId));
      state.privateWords = loadPrivateWords(); state.data.private = state.privateWords;
      state.privateStorageRaw = localStorage.getItem(PRIVATE_WORDS_KEY);
      state.starRecord = await starStore.read(); state.starError = ""; starUi.summary(state.starRecord);
    });
  } catch (error) {
    state.starError = error.message || "星图数据库无法打开。";
    starUi.unavailable(state.starError);
    if (localStorage.getItem(STAR_PRIVATE_JOURNAL_KEY) || localStorage.getItem(RESTORE_JOURNAL_KEY)) {
      restoreBlocked = true; document.body.inert = true;
      alert("自建词与星图恢复尚未完成，请释放存储空间后重新打开页面。");
      throw error;
    }
  }
}


async function refreshStorageUsage() {
  const el = document.getElementById("storage-usage-status");
  if (!el) return;
  const estimate = await estimateStorageUsage();
  const modeLabel = storageOverflowed ? "IndexedDB 增量主存" : learningStore ? "IndexedDB 索引与增量同步已启用" : "基础本地存储";
  if (!estimate) { el.textContent = `本地存储：${modeLabel}`; return; }
  const mb = bytes => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  el.textContent = `本地存储：约 ${mb(estimate.usage)} / ${mb(estimate.quota)} · ${modeLabel}`;
}
async function initialiseLearningStore() {
  try {
    learningStore = await openLearningStore();
    if (!learningStore) return;
    const localEmpty = localStorage.getItem(STORAGE_KEY) === null && localStorage.getItem(EVENTS_KEY) === null;
    const idbSnapshot = await learningStore.readLearningSnapshot();
    const reconciled = reconcileLearningRecords({
      localProgress: state.progress,
      localEvents: state.events,
      idbSnapshot,
      overflowed: storageOverflowed,
      localEmpty
    });
    if (reconciled.source === "idb") {
      state.progress = reconciled.progress;
      state.events = reconciled.events;
    } else if (!idbSnapshot.events.length && !Object.keys(idbSnapshot.progress).length && (state.events.length || Object.keys(state.progress).length)) {
      learningStore.replaceLearningSnapshot(state.progress, state.events).catch(() => {});
    }
  } catch (error) {
    console.warn("IndexedDB learning store unavailable", error);
    learningStore = null;
  }
  refreshStorageUsage();
}
if (syncChannel) {
  syncChannel.addEventListener("message", async event => {
    const payload = event.data;
    if (!payload || payload.tabId === TAB_ID || backupOperationBusy || restoreBlocked) return;
    if (payload.type === "rating" && payload.key && payload.progressItem && payload.event?.eventId) {
      const existing = state.progress[payload.key];
      if (!existing || (payload.progressItem.seen || 0) >= (existing.seen || 0)) {
        state.progress[payload.key] = payload.progressItem;
      }
      if (!state.events.some(item => item.eventId === payload.event.eventId)) {
        state.events.push(payload.event);
        state.events.sort((a, b) => a.timestamp - b.timestamp);
      }
      updateStats();
      renderExportPreview();
      return;
    }
    if (payload.type === "snapshot-changed") {
      storageOverflowed = localStorage.getItem(STORAGE_MODE_KEY) === "idb-overflow";
      if (storageOverflowed && learningStore) {
        try {
          const snap = await learningStore.readLearningSnapshot();
          state.progress = snap.progress;
          state.events = snap.events;
        } catch { /* keep current */ }
      } else {
        state.progress = loadProgress();
        state.events = loadEvents();
      }
      state.quizMistakes = loadQuizMistakes();
      state.parentBackupIds = loadParentBackupIds();
      updateStats();
      renderQuizMistakes();
      renderExportPreview();
    }
  });
}
window.__elpPerf = () => ({
  ...dataClient.getMetrics(),
  measures: { ...perfMeasures },
  idbReady: Boolean(learningStore),
  storageOverflowed
});

await Promise.all([initialiseLearningStore(), initialiseStarLinking()]);
loadData();
