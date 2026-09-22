const LIBRARIES = {
  cet6: { label: "CET6", file: "data/cet6.json" },
  postgrad: { label: "考研", file: "data/postgrad.json" },
  toefl: { label: "TOEFL", file: "data/toefl.json" },
  sat: { label: "SAT", file: "data/sat.json" }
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
const FETCH_TIMEOUT_MS = 45000;
const STORAGE_KEY = "elp-progress-v1";
const EVENTS_KEY = "elp-events-v1";
const QUIZ_MISTAKES_KEY = "elp-quiz-mistakes-v1";
const LOOP_REVIEW_MODE = "loop-review";
const TARGET_KEY = "elp-daily-target-v1";
const DIRECTION_KEY = "elp-direction-v1";
const THEME_KEY = "elp-theme-v1";
const WEIGHTS_KEY = "elp-library-weights-v1";
const CUSTOM_WEIGHTS_KEY = "elp-library-custom-weights-v1";
const BACKUP_FORMAT = "elp-learning-data";
const BACKUP_VERSION = 1;
const WEIGHT_PRESETS = {
  equal: { cet6: 25, postgrad: 25, toefl: 25, sat: 25 },
  cet6: { cet6: 70, postgrad: 15, toefl: 10, sat: 5 },
  postgrad: { cet6: 15, postgrad: 70, toefl: 10, sat: 5 },
  toefl: { cet6: 10, postgrad: 10, toefl: 70, sat: 10 },
  sat: { cet6: 10, postgrad: 10, toefl: 10, sat: 70 }
};
const EXPORT_PAGE_SIZE = 10;
const EXPORT_RATINGS = ["hard", "mid", "easy"];
const state = { data: {}, phonetics: {}, selected: ["cet6", "postgrad", "toefl", "sat"], selectedWords: [], selectedWordByKey: new Map(), selectedWordByWord: new Map(), mode: "learn", direction: loadDirection(), theme: loadTheme(), weights: loadWeights(), customWeights: loadCustomWeights(), weightPreset: "custom", weightAnimation: null, queue: [], position: 0, loopReviewWords: [], loopReviewRangeTouched: false, activeDateTimeTarget: "", loopReviewQueue: [], loopReviewPosition: 0, loopReviewReviewedCount: 0, loopReviewActive: false, loopReviewRevealed: false, loopReviewQuizAnswered: false, loopReviewCurrentRated: false, revealed: false, quizAnswered: false, currentRated: false, quizAdvanceTimer: null, animateCard: false, search: "", exportQuery: "", exportRatings: [...EXPORT_RATINGS], exportPage: 1, progress: loadProgress(), events: loadEvents(), quizMistakes: loadQuizMistakes(), dailyTarget: loadDailyTarget() };
let postRatingRefreshFrame = null;
let postRatingRefreshTimer = null;

function loadProgress() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { return {}; } }
function loadEvents() { try { const events = JSON.parse(localStorage.getItem(EVENTS_KEY)); return Array.isArray(events) ? events : []; } catch { return []; } }
function loadQuizMistakes() { try { const saved = JSON.parse(localStorage.getItem(QUIZ_MISTAKES_KEY)); return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {}; } catch { return {}; } }
function loadDailyTarget() { const saved = Number(localStorage.getItem(TARGET_KEY)); return Number.isFinite(saved) ? Math.min(200, Math.max(20, Math.round(saved))) : 20; }
function loadDirection() { return localStorage.getItem(DIRECTION_KEY) === "zh-en" ? "zh-en" : "en-zh"; }
function loadTheme() { return localStorage.getItem(THEME_KEY) === "night" ? "night" : "day"; }
function loadWeights() { try { const saved = JSON.parse(localStorage.getItem(WEIGHTS_KEY)); return Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Number.isFinite(Number(saved?.[id])) ? Math.min(100, Math.max(0, Number(saved[id]))) : 25])); } catch { return { ...WEIGHT_PRESETS.equal }; } }
function loadCustomWeights() { try { const saved = JSON.parse(localStorage.getItem(CUSTOM_WEIGHTS_KEY)); if (!saved || typeof saved !== "object") return null; return Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Number.isFinite(Number(saved[id])) ? Math.min(100, Math.max(0, Number(saved[id]))) : 25])); } catch { return null; } }
function saveProgress() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress)); }
function saveEvents() { localStorage.setItem(EVENTS_KEY, JSON.stringify(state.events)); }
function saveQuizMistakes() { localStorage.setItem(QUIZ_MISTAKES_KEY, JSON.stringify(state.quizMistakes)); }
function saveDailyTarget() { localStorage.setItem(TARGET_KEY, String(state.dailyTarget)); }
function saveDirection() { localStorage.setItem(DIRECTION_KEY, state.direction); }
function saveTheme() { localStorage.setItem(THEME_KEY, state.theme); }
function saveWeights() { localStorage.setItem(WEIGHTS_KEY, JSON.stringify(state.weights)); }
function saveCustomWeights() { localStorage.setItem(CUSTOM_WEIGHTS_KEY, JSON.stringify(state.customWeights)); }
function setDataBackupStatus(text, good = true) { const element = document.getElementById("data-backup-status"); if (element) { element.textContent = text; element.style.color = good ? "var(--muted)" : "var(--red)"; } }
function backupHistory() {
  const history = new Map();
  const sourceFor = word => Object.keys(LIBRARIES).find(id => (state.data[id] || []).some(item => item.word === word)) || "";
  state.events.forEach(event => {
    if (!event?.word) return;
    const key = `${event.source || sourceFor(event.word)}:${event.word}`;
    const item = history.get(key) || { word: event.word, source: event.source || sourceFor(event.word), firstLearnedAt: event.timestamp, lastLearnedAt: event.timestamp, attempts: 0, ratings: { hard: 0, mid: 0, easy: 0, skip: 0 } };
    item.firstLearnedAt = Math.min(item.firstLearnedAt || event.timestamp, event.timestamp);
    item.lastLearnedAt = Math.max(item.lastLearnedAt || event.timestamp, event.timestamp);
    item.attempts += 1;
    if (Object.prototype.hasOwnProperty.call(item.ratings, event.rating)) item.ratings[event.rating] += 1;
    history.set(key, item);
  });
  Object.entries(state.progress).forEach(([word, progress]) => {
    const source = sourceFor(word); const key = `${source}:${word}`;
    if (!history.has(key)) history.set(key, { word, source, firstLearnedAt: null, lastLearnedAt: null, attempts: Number(progress.seen) || 0, ratings: { hard: Number(progress.wrong) || 0, mid: 0, easy: Number(progress.correct) || 0, skip: Number(progress.skipped) || 0 } });
  });
  return [...history.values()].sort((a, b) => (b.lastLearnedAt || 0) - (a.lastLearnedAt || 0));
}
function buildBackupPayload() {
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), settings: { selected: [...state.selected], mode: state.mode, direction: state.direction, theme: state.theme, dailyTarget: state.dailyTarget, weights: { ...state.weights }, customWeights: state.customWeights ? { ...state.customWeights } : null, weightPreset: state.weightPreset }, records: { progress: state.progress, events: state.events, quizMistakes: state.quizMistakes }, history: backupHistory() };
}
function finiteNumber(value, fallback = 0) { const number = Number(value); return Number.isFinite(number) ? number : fallback; }
function normalizeBackupWeights(value, fallback = WEIGHT_PRESETS.equal) { const source = value && typeof value === "object" && !Array.isArray(value) ? value : fallback; return Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Math.min(100, Math.max(0, finiteNumber(source[id], fallback[id] ?? 25)))])); }
function normalizeBackupData(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.format !== BACKUP_FORMAT || Number(payload.version) !== BACKUP_VERSION) throw new Error("文件不是兼容的 ELP 学习数据备份");
  const settings = payload.settings && typeof payload.settings === "object" ? payload.settings : {};
  const records = payload.records && typeof payload.records === "object" ? payload.records : {};
  const progress = {};
  if (records.progress && typeof records.progress === "object" && !Array.isArray(records.progress)) Object.entries(records.progress).forEach(([word, item]) => { if (word && item && typeof item === "object") progress[word] = { seen: Math.max(0, Math.round(finiteNumber(item.seen))), correct: Math.max(0, Math.round(finiteNumber(item.correct))), wrong: Math.max(0, Math.round(finiteNumber(item.wrong))), skipped: Math.max(0, Math.round(finiteNumber(item.skipped))), due: Math.max(0, finiteNumber(item.due)), last: typeof item.last === "string" ? item.last : "", rating: ["hard", "mid", "easy", "skip"].includes(item.rating) ? item.rating : "" }; });
  const events = Array.isArray(records.events) ? records.events.filter(event => event && typeof event === "object" && String(event.word || "").trim() && Number.isFinite(Number(event.timestamp))).map(event => ({ timestamp: Math.max(0, Math.round(Number(event.timestamp))), word: String(event.word).trim(), source: Object.prototype.hasOwnProperty.call(LIBRARIES, event.source) ? event.source : "", rating: ["hard", "mid", "easy", "skip"].includes(event.rating) ? event.rating : "mid", mode: ["learn", "quiz", "review", LOOP_REVIEW_MODE].includes(event.mode) ? event.mode : "learn" })) : [];
  const quizMistakes = {};
  if (records.quizMistakes && typeof records.quizMistakes === "object" && !Array.isArray(records.quizMistakes)) Object.values(records.quizMistakes).forEach(item => { if (!item || typeof item !== "object" || !String(item.word || "").trim() || !Object.prototype.hasOwnProperty.call(LIBRARIES, item.source)) return; const word = String(item.word).trim(); quizMistakes[`${item.source}:${word}`] = { word, source: item.source, count: Math.max(1, Math.round(finiteNumber(item.count, 1))), firstWrongAt: Math.max(0, Math.round(finiteNumber(item.firstWrongAt))), lastWrongAt: Math.max(0, Math.round(finiteNumber(item.lastWrongAt))) }; });
  const selected = Array.isArray(settings.selected) ? settings.selected.filter(id => Object.prototype.hasOwnProperty.call(LIBRARIES, id)) : Object.keys(LIBRARIES);
  const weights = normalizeBackupWeights(settings.weights);
  const customWeights = settings.customWeights === null || settings.customWeights === undefined ? null : normalizeBackupWeights(settings.customWeights);
  const mode = ["learn", "quiz", "review", LOOP_REVIEW_MODE].includes(settings.mode) ? settings.mode : "learn";
  const direction = settings.direction === "zh-en" ? "zh-en" : "en-zh";
  const theme = settings.theme === "night" ? "night" : "day";
  const dailyTarget = Math.min(200, Math.max(20, Math.round(finiteNumber(settings.dailyTarget, 20))));
  const weightPreset = ["equal", "cet6", "postgrad", "toefl", "sat", "custom"].includes(settings.weightPreset) ? settings.weightPreset : (matchingWeightPreset(weights) || "custom");
  return { progress, events, quizMistakes, selected, mode, direction, theme, dailyTarget, weights, customWeights, weightPreset };
}
function exportLearningData() { const payload = JSON.stringify(buildBackupPayload(), null, 2); const blob = new Blob([payload], { type: "application/json;charset=utf-8" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `ELP-学习数据-${todayKey()}.json`; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url); setDataBackupStatus(`已导出 ${Object.keys(state.progress).length} 个词条和 ${state.events.length} 条记录`); }
async function importLearningData(file) {
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) { setDataBackupStatus("备份文件超过 25 MB，未导入", false); return; }
  try {
    const payload = normalizeBackupData(JSON.parse(await file.text()));
    if (!confirm("导入会覆盖当前学习记录、历史记录和偏好设置，确定继续吗？")) return;
    state.progress = payload.progress; state.events = payload.events; state.quizMistakes = payload.quizMistakes; state.selected = payload.selected; state.mode = payload.mode; state.direction = payload.direction; state.theme = payload.theme; state.dailyTarget = payload.dailyTarget; state.weights = payload.weights; state.customWeights = payload.customWeights; state.weightPreset = payload.weightPreset;
    saveProgress(); saveEvents(); saveQuizMistakes(); saveDailyTarget(); saveDirection(); saveTheme(); saveWeights(); saveCustomWeights();
    document.querySelectorAll("[data-library]").forEach(input => { input.checked = state.selected.includes(input.dataset.library); });
    document.querySelectorAll("[data-mode]").forEach(button => button.classList.toggle("active", button.dataset.mode === state.mode));
    setText("mode-title", modeTitle(state.mode)); syncLoopReviewControls();
    state.queue = []; state.position = 0; state.loopReviewQueue = []; state.loopReviewPosition = 0; state.loopReviewReviewedCount = 0; state.loopReviewActive = false; state.revealed = false; state.quizAnswered = false; state.currentRated = false; state.exportPage = 1; state.exportQuery = ""; document.getElementById("export-search").value = "";
    rebuildSelectedWordIndex(); applyDailyTarget(state.dailyTarget); syncDirectionButtons(); syncTheme(); syncWeightControls(); setDefaultLoopReviewRange(); if (state.mode === LOOP_REVIEW_MODE) applyLoopReviewRange(); else refreshQueue(); updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview(); setDataBackupStatus(`已导入 ${Object.keys(state.progress).length} 个词条和 ${state.events.length} 条记录`);
  } catch (error) { setDataBackupStatus(error.message || "导入失败，请选择 ELP 导出的 JSON 文件", false); }
}
function rebuildSelectedWordIndex() {
  state.selectedWords = state.selected.flatMap(id => (state.data[id] || []).map(entry => ({ ...entry, source: id })));
  state.selectedWordByKey = new Map(state.selectedWords.map(word => [`${word.source}:${word.word}`, word]));
  state.selectedWordByWord = new Map();
  state.selectedWords.forEach(word => { if (!state.selectedWordByWord.has(word.word)) state.selectedWordByWord.set(word.word, word); });
}
function allSelectedWords() { return state.selectedWords; }
function selectedWordFor(word, source = "") { return state.selectedWordByKey.get(`${source}:${word}`) || state.selectedWordByWord.get(word); }
function currentWord() { return state.queue[state.position]; }
function modeTitle(mode) { return mode === "learn" ? "主动学习" : mode === "quiz" ? "快速测验" : mode === LOOP_REVIEW_MODE ? "循环复习" : "间隔复习"; }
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
    state.queue = [match]; state.position = 0; state.revealed = true; state.quizAnswered = false; state.currentRated = false; renderCard(); centerStudyPanel();
  }));
}
function syncDateTimeDisplays() {
  ["loop-review-start", "loop-review-end", "export-start", "export-end"].forEach(id => {
    const value = document.getElementById(id)?.value;
    const display = document.querySelector(`[data-datetime-display="${id}"]`);
    if (display) display.textContent = value ? value.replace("T", " ") : "选择日期和时间";
  });
}
function parseLoopReviewDateTime(dateValue, timeValue) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateValue || "").trim());
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(String(timeValue || "").trim());
  if (!dateMatch || !timeMatch) return null;
  const result = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]), Number(timeMatch[1]), Number(timeMatch[2]));
  return result.getFullYear() === Number(dateMatch[1]) && result.getMonth() === Number(dateMatch[2]) - 1 && result.getDate() === Number(dateMatch[3]) && result.getHours() === Number(timeMatch[1]) && result.getMinutes() === Number(timeMatch[2]) ? result : null;
}
function openDateTimeDialog(targetId) {
  const target = document.getElementById(targetId);
  const dialog = document.getElementById("loop-review-datetime-dialog");
  if (!target || !dialog) return;
  const value = target.value || localDateTimeValue(new Date());
  const [date, time] = value.split("T");
  state.activeDateTimeTarget = targetId;
  document.getElementById("loop-review-date").value = date || "";
  document.getElementById("loop-review-time").value = time || "";
  setText("loop-review-datetime-title", targetId.endsWith("-start") ? "设置开始时间" : "设置结束时间");
  setText("loop-review-datetime-error", "");
  if (typeof dialog.showModal === "function") dialog.showModal();
}
function closeDateTimeDialog() { const dialog = document.getElementById("loop-review-datetime-dialog"); if (dialog?.open) dialog.close(); }
function confirmDateTimeDialog() {
  const result = parseLoopReviewDateTime(document.getElementById("loop-review-date")?.value, document.getElementById("loop-review-time")?.value);
  if (!result) { setText("loop-review-datetime-error", "请输入有效的日期和时间，例如 2026-09-18、22:14。"); return; }
  const target = document.getElementById(state.activeDateTimeTarget);
  if (!target) return;
  target.value = localDateTimeValue(result);
  syncDateTimeDisplays();
  if (state.activeDateTimeTarget.startsWith("loop-review-")) markLoopReviewRangeTouched();
  closeDateTimeDialog();
}
function setDefaultLoopReviewRange({ refreshEnd = false } = {}) {
  const startInput = document.getElementById("loop-review-start");
  const endInput = document.getElementById("loop-review-end");
  if (!startInput || !endInput) return;
  const end = new Date();
  if (!startInput.value) {
    const start = new Date(end);
    start.setDate(start.getDate() - 7);
    startInput.value = localDateTimeValue(start);
  }
  if (!endInput.value || (refreshEnd && !state.loopReviewRangeTouched)) endInput.value = localDateTimeValue(end);
  syncDateTimeDisplays();
}
function syncLoopReviewControls() { show("loop-review-controls", state.mode === LOOP_REVIEW_MODE); }
function saveLoopReviewSession() {
  if (!state.loopReviewActive) return;
  state.loopReviewQueue = state.queue;
  state.loopReviewPosition = state.position;
  state.loopReviewRevealed = state.revealed;
  state.loopReviewQuizAnswered = state.quizAnswered;
  state.loopReviewCurrentRated = state.currentRated;
}
function restoreLoopReviewSession() {
  if (!state.loopReviewActive) return false;
  state.queue = state.loopReviewQueue;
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
  state.loopReviewPosition = 0; state.loopReviewReviewedCount = 0; state.loopReviewActive = true;
  state.loopReviewRevealed = false; state.loopReviewQuizAnswered = false; state.loopReviewCurrentRated = false;
  state.queue = state.loopReviewQueue;
  state.position = state.loopReviewPosition; state.revealed = false; state.quizAnswered = false; state.currentRated = false;
  setText("loop-review-status", !result.valid ? "请选择有效的开始和结束时间。" : result.words.length ? `已找到 ${result.words.length} 个词，将持续循环训练。` : "所选时间段没有标记为“模糊”或“不认识”的单词。");
  renderCard();
}
function todayKey() { const now = new Date(); const pad = value => String(value).padStart(2, "0"); return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`; }
function todayLearnedCount() { return Object.values(state.progress).filter(item => item.last === todayKey()).length; }
function progressFor(word) { return { seen: 0, correct: 0, wrong: 0, skipped: 0, due: 0, last: "", rating: "", ...(state.progress[word] || {}) }; }
function uniqueBy(items, keyFor) { const seen = new Set(); return items.filter(item => { const key = keyFor(item); if (seen.has(key)) return false; seen.add(key); return true; }); }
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
function applyEtymologyEntries(payload) {
  const entries = payload && typeof payload.entries === "object" && !Array.isArray(payload.entries) ? payload.entries : {};
  state.data.cet6 = (state.data.cet6 || []).map(entry => {
    const etymology = entries[String(entry.word || "").trim().toLowerCase()];
    return etymology ? { ...entry, ...etymology } : entry;
  });
}
function markProgress(word, rating) {
  const old = progressFor(word.word); const now = Date.now();
  const delay = rating === "easy" ? 7 : rating === "mid" ? 2 : 0;
  state.progress[word.word] = { seen: old.seen + 1, correct: old.correct + (rating === "easy" ? 1 : 0), wrong: old.wrong + (rating === "easy" || rating === "skip" ? 0 : 1), skipped: old.skipped + (rating === "skip" ? 1 : 0), due: now + delay * 86400000, last: todayKey(), rating };
  state.events.push({ timestamp: now, word: word.word, source: word.source, rating, mode: state.mode });
  state.currentRated = true;
  saveProgress();
  saveEvents();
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
function shuffle(items) { const result = [...items]; for (let index = result.length - 1; index > 0; index -= 1) { const randomIndex = Math.floor(Math.random() * (index + 1)); [result[index], result[randomIndex]] = [result[randomIndex], result[index]]; } return result; }
function setText(id, value) { document.getElementById(id).textContent = value; }
function show(id, visible = true) { document.getElementById(id).classList.toggle("is-hidden", !visible); }
function normalizeMeaning(value) { return String(value || "").replace(/^\([^)]{1,12}\)\s*/, "").replace(/\s*[<＜]\s*$/, "").replace(/\s*([,，;；])\s*/g, "$1").trim(); }
function meanings(word) { return uniqueBy((word.translations || []).map(t => { const translation = normalizeMeaning(t.translation); return `${translation}${t.type ? ` (${t.type})` : ""}`; }).filter(Boolean), value => value); }
function setStatus(text, good = true) { const el = document.getElementById("load-status"); el.textContent = text; el.style.color = good ? "var(--green)" : "var(--red)"; }
function applyDailyTarget(value) { const numeric = Number(value); state.dailyTarget = Number.isFinite(numeric) ? Math.min(200, Math.max(20, Math.round(numeric))) : 20; saveDailyTarget(); document.getElementById("daily-target").value = state.dailyTarget; setText("daily-target-label", state.dailyTarget); }
function directionLabel() { return state.direction === "zh-en" ? "中文释义 → English" : "English → 中文"; }
function syncDirectionButtons() { document.querySelectorAll("[data-direction]").forEach(item => item.classList.toggle("active", item.dataset.direction === state.direction)); }
function syncTheme() { document.body.dataset.theme = state.theme; const button = document.getElementById("theme-toggle"); button.textContent = state.theme === "night" ? "日间模式" : "夜间模式"; button.title = state.theme === "night" ? "切换日间模式" : "切换夜间模式"; }
function matchingWeightPreset(weights) { return Object.keys(WEIGHT_PRESETS).find(name => Object.keys(LIBRARIES).every(id => weights[id] === WEIGHT_PRESETS[name][id])); }
function syncWeightControls() { document.querySelectorAll("[data-weight-library]").forEach(input => { const id = input.dataset.weightLibrary; const value = state.weights[id] ?? 25; const active = state.selected.includes(id); input.value = value; input.disabled = !active; input.closest(".weight-control")?.classList.toggle("is-disabled", !active); const output = document.getElementById(`weight-value-${id}`); if (output) output.textContent = active ? `${value}%` : "未启用"; }); document.querySelectorAll("[data-preset]").forEach(button => button.classList.toggle("active", button.dataset.preset === state.weightPreset)); const saved = Boolean(state.customWeights); const matchesSaved = saved && Object.keys(LIBRARIES).every(id => state.weights[id] === state.customWeights[id]); const saveButton = document.getElementById("save-custom-weight"); if (saveButton) saveButton.textContent = saved ? "更新自定义" : "保存自定义"; const status = document.getElementById("custom-weight-status"); if (status) status.textContent = !saved ? "手动调整仅对当前分布生效" : (state.weightPreset === "custom" && !matchesSaved ? "本次调整尚未保存，点击更新自定义" : "可随时加载已保存的自定义分布"); }
function cancelWeightAnimation() { if (state.weightAnimation) { cancelAnimationFrame(state.weightAnimation); state.weightAnimation = null; } }
function animateWeightPreset(name, target) { cancelWeightAnimation(); const start = { ...state.weights }; const startedAt = performance.now(); const duration = 520; const step = now => { const progress = Math.min(1, (now - startedAt) / duration); const eased = 1 - Math.pow(1 - progress, 3); state.weights = Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Math.round((start[id] + (target[id] - start[id]) * eased) / 5) * 5])); syncWeightControls(); if (progress < 1) state.weightAnimation = requestAnimationFrame(step); else { state.weightAnimation = null; state.weights = { ...target }; state.weightPreset = name; saveWeights(); syncWeightControls(); refreshQueue(); } }; state.weightAnimation = requestAnimationFrame(step); }
function applyWeightPreset(name) { if (name === "custom") { if (!state.customWeights) { state.weightPreset = "custom"; syncWeightControls(); return; } animateWeightPreset("custom", state.customWeights); return; } if (!WEIGHT_PRESETS[name]) return; animateWeightPreset(name, WEIGHT_PRESETS[name]); }
function saveCurrentCustomWeights() { cancelWeightAnimation(); state.customWeights = { ...state.weights }; state.weightPreset = "custom"; saveCustomWeights(); saveWeights(); syncWeightControls(); }
function updateLibraryCounts() { document.querySelectorAll("[data-library]").forEach(input => { const count = input.closest(".library-option")?.querySelector("small"); if (count) count.textContent = (state.data[input.dataset.library] || []).length.toLocaleString(); }); }

function initialiseLoadedData() {
  rebuildSelectedWordIndex();
  state.weightPreset = state.customWeights && Object.keys(LIBRARIES).every(id => state.weights[id] === state.customWeights[id]) ? "custom" : (matchingWeightPreset(state.weights) || "custom");
  updateLibraryCounts(); applyDailyTarget(state.dailyTarget); syncDirectionButtons(); syncTheme(); syncWeightControls(); setDefaultLoopReviewRange(); syncLoopReviewControls();
  if (!document.getElementById("export-start").value) setDefaultExportRange();
  refreshQueue(); updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview();
}
async function loadSupplementData() {
  for (const [id, file] of Object.entries(DICT_FILES)) {
    if (!state.data[id]) continue;
    try {
      const response = await fetchWithTimeout(file);
      if (!response.ok) continue;
      const dictEntries = await response.json();
      state.data[id] = mergeLibraryEntries([...(state.data[id] || []), ...dictEntries]);
      updateLibraryCounts();
    } catch (error) { console.warn(`Optional dictionary supplement unavailable: ${file}`, error); }
    rebuildLoadedWordIndex();
  }
  try {
    const response = await fetchWithTimeout(ETYMOLOGY_FILES.cet6);
    if (response.ok) applyEtymologyEntries(await response.json());
  } catch (error) { console.warn(`Optional etymology supplement unavailable: ${ETYMOLOGY_FILES.cet6}`, error); }
  try { await loadPhonetics(); } catch (error) { console.warn("Optional phonetics unavailable", error); }
  rebuildLoadedWordIndex();
  setStatus("词库已就绪");
  updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview(); renderCard();
}
function rebuildLoadedWordIndex() {
  const currentKeys = state.queue.map(word => `${word.source}:${word.word}`);
  rebuildSelectedWordIndex();
  state.queue = state.queue.map((word, index) => selectedWordFor(word.word, word.source) || state.selectedWords.find(item => `${item.source}:${item.word}` === currentKeys[index]) || word);
}
async function fetchWithTimeout(file) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try { return await fetch(file, { signal: controller.signal }); } finally { window.clearTimeout(timer); }
}
async function loadLibrary(id) {
  const file = LIBRARIES[id]?.file;
  if (!file) return false;
  try {
    const response = await fetchWithTimeout(file);
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    state.data[id] = mergeLibraryEntries(await response.json());
    updateLibraryCounts();
    return true;
  } catch (error) {
    console.warn(`Library unavailable: ${file}`, error);
    return false;
  }
}
function showLoadError() {
  setStatus("词库暂时无法加载", false);
  setText("word", "暂时无法加载词库");
  setText("word-phonetic", "请检查网络连接");
  setText("word-source", "加载失败后可重试");
  setText("definition", "词库文件未能加载。请检查网络后点击“重试加载”，无需重新安装 PWA。");
  show("definition"); show("reveal-button", false); show("retry-load", true);
}
async function loadData() {
  show("retry-load", false);
  setStatus("正在加载 CET6");
  const initialLoaded = await loadLibrary(INITIAL_LIBRARY);
  if (!initialLoaded) {
    for (const id of Object.keys(LIBRARIES).filter(item => item !== INITIAL_LIBRARY)) {
      if (await loadLibrary(id)) break;
    }
  }
  if (!Object.keys(state.data).length) { showLoadError(); return; }
  initialiseLoadedData();
  setStatus("基础词库已就绪");
  const backgroundLibraries = Object.keys(LIBRARIES).filter(id => !state.data[id]);
  if (backgroundLibraries.length) setStatus("基础词库后台加载中");
  Promise.all(backgroundLibraries.map(loadLibrary)).then(() => {
    rebuildLoadedWordIndex();
    updateLibraryCounts();
    if (!currentWord()) refreshQueue();
    updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview();
    setStatus("词库已就绪");
  });
  window.setTimeout(() => loadSupplementData().catch(error => console.warn("Optional dictionary data unavailable", error)), 1200);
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
          }
        } catch { /* Optional phonetic rows can be skipped safely. */ }
      });
    } catch { /* Missing optional phonetic files do not block startup. */ }
  }));
}
function weightedSample(items, count) {
  const groups = new Map();
  items.forEach(item => { if (!groups.has(item.source)) groups.set(item.source, []); groups.get(item.source).push(item); });
  const result = [];
  while (result.length < count && groups.size) {
    const available = [...groups.entries()].filter(([, group]) => group.length);
    const weighted = available.map(([source, group]) => ({ source, group, weight: Number(state.weights[source]) || 0 }));
    const totalWeight = weighted.reduce((sum, item) => sum + item.weight, 0);
    const target = Math.random() * (totalWeight || weighted.length);
    let cursor = 0;
    let selected = weighted[weighted.length - 1];
    for (const item of weighted) { cursor += totalWeight ? item.weight : 1; if (target < cursor) { selected = item; break; } }
    const index = Math.floor(Math.random() * selected.group.length);
    result.push(selected.group.splice(index, 1)[0]);
    if (!selected.group.length) groups.delete(selected.source);
  }
  return result;
}
function refreshQueue() {
  if (state.mode === LOOP_REVIEW_MODE) { restoreLoopReviewSession(); return; }
  const words = allSelectedWords(); const due = words.filter(w => progressFor(w.word).due && progressFor(w.word).due <= Date.now());
  const eligible = state.mode === "review" ? due : words.filter(w => !progressFor(w.word).last || progressFor(w.word).last !== todayKey());
  state.queue = weightedSample(eligible, state.dailyTarget);
  if (!state.queue.length && state.mode !== "review") state.queue = weightedSample(words, state.dailyTarget);
  state.position = 0; state.revealed = false; state.quizAnswered = false; state.currentRated = false; renderCard();
}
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
  const wordBounds = state.direction === "zh-en" || word.classList.contains("meaning-prompt") ? CARD_FONT_BOUNDS.prompt : CARD_FONT_BOUNDS.word;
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
  const word = currentWord(); const total = state.queue.length; const progress = state.mode === LOOP_REVIEW_MODE ? (total ? `${state.loopReviewReviewedCount + 1} / ${total}` : "0 / 0") : state.mode === "review" ? (total ? `${Math.min(state.position + 1, total)} / ${total}` : "0 / 0") : `${todayLearnedCount()} / ${state.dailyTarget}`;
  setText("queue-label", state.mode === "review" ? "到期复习" : state.mode === LOOP_REVIEW_MODE ? "循环训练" : state.mode === "quiz" ? "四选一测验" : "今日队列"); setText("queue-count", progress);
  if (!word) { show("study-card", false); show("quiz-options", false); show("empty-state"); setText("empty-title", state.mode === LOOP_REVIEW_MODE ? "没有可循环复习的词" : "这一轮完成了"); setText("empty-description", state.mode === LOOP_REVIEW_MODE ? "所选时间段没有标记为“模糊”或“不认识”的单词，请调整时间范围。" : "换一个词库范围，或进入复习模式继续巩固。"); return; }
  setText("empty-title", "这一轮完成了"); setText("empty-description", "换一个词库范围，或进入复习模式继续巩固。");
  show("study-panel"); show("study-card"); show("empty-state", false); const card = document.getElementById("study-card"); card.classList.toggle("word-transition", state.animateCard); state.animateCard = false; const prompt = document.getElementById("word"); prompt.classList.toggle("meaning-prompt", state.direction === "zh-en" && !state.revealed); setText("word", state.direction === "zh-en" ? (meanings(word).join("；") || "暂无释义") : word.word); setText("word-phonetic", state.direction === "zh-en" && !state.revealed ? "" : phoneticFor(word)); setText("word-source", directionLabel()); setText("word-level", LIBRARIES[word.source].label); setText("word-index", String(state.position + 1).padStart(2, "0"));
  setText("answer-hint", ""); document.getElementById("answer-hint").classList.remove("is-correct", "is-wrong"); show("answer-hint", false);
  const definition = document.getElementById("definition"); definition.innerHTML = state.direction === "zh-en" ? `<span>${escapeHtml(word.word)}</span>` : meanings(word).map(m => `<span>${escapeHtml(m)}</span>`).join(" · "); definition.classList.toggle("direction-en-zh", state.direction === "en-zh"); definition.classList.toggle("direction-zh-en", state.direction === "zh-en"); definition.classList.toggle("is-revealed", state.revealed);
  const phrases = (word.phrases || []).slice(0, 5); const phraseBlock = phrases.map(p => `<div><strong>${escapeHtml(p.phrase)}</strong>${escapeHtml(p.translation)}</div>`).join(""); renderCardSection("phrases", "常用短语", phraseBlock);
  const sentences = (word.sentences || []).slice(0, 3); const examSentences = (word.examSentences || []).slice(0, 2); const sentenceBlock = [...sentences.map(item => `<div><strong>例句</strong>${escapeHtml(item.sentence)}${item.translation ? `<span>${escapeHtml(item.translation)}</span>` : ""}</div>`), ...examSentences.map(item => `<div><strong>真题</strong>${escapeHtml(item.sentence)}${item.source ? `<span>${escapeHtml(item.source)}</span>` : ""}</div>`)]; renderCardSection("sentences", "例句与真题", sentenceBlock.join(""));
  const etymologyText = String(word.etymology?.summary || "").trim(); const morphemes = Array.isArray(word.morphemes) ? word.morphemes.filter(item => item?.form && item?.meaning) : []; const etymologyBlock = [etymologyText ? `<div class="etymology-section"><strong>词源</strong><p>${escapeHtml(etymologyText)}</p></div>` : "", morphemes.length ? `<div class="etymology-section"><strong>词根词缀</strong><div class="morpheme-list">${morphemes.map(item => `<span><b>${escapeHtml(item.form)}</b><small>${escapeHtml(item.meaning)}</small></span>`).join("")}</div></div>` : ""].join(""); renderCardSection("etymology", "词源与词根词缀", etymologyBlock);
  show("definition", state.revealed); show("phrases", state.revealed && phrases.length); show("sentences", state.revealed && sentenceBlock.length); show("etymology", state.revealed && Boolean(etymologyBlock)); show("reveal-button", !state.revealed); show("rating-actions", state.revealed && state.mode !== "quiz"); show("quiz-options", state.mode === "quiz");
  if (state.mode === "quiz") renderQuiz(word); else document.getElementById("quiz-options").innerHTML = "";
  scheduleCardFit();
}
function phoneticFor(word) { const phonetic = word.phonetics && (word.phonetics.us || word.phonetics.uk) ? word.phonetics : state.phonetics[word.source]?.[word.word]; const values = value => (Array.isArray(value) ? value : String(value || "").split(/[;；]/)).map(item => item.trim()).filter(Boolean); const us = values(phonetic?.us); const uk = values(phonetic?.uk); if (!us.length && !uk.length) return "音标暂无"; return [us.length && `US ${us.map(value => `/${value}/`).join(" ")}`, uk.length && `UK ${uk.map(value => `/${value}/`).join(" ")}`].filter(Boolean).join(" · "); }
function renderQuiz(answer) {
  setText("word", state.direction === "zh-en" ? (meanings(answer).join("；") || "暂无释义") : answer.word); setText("word-source", directionLabel()); const pool = allSelectedWords().filter(item => item.word !== answer.word); const options = shuffle([answer, ...shuffle(pool).slice(0, 3)]); document.getElementById("quiz-options").innerHTML = options.map((option, index) => `<button class="quiz-option" data-answer="${escapeHtml(option.word)}"><b>${String.fromCharCode(65 + index)}</b>&nbsp; ${escapeHtml(state.direction === "zh-en" ? option.word : (meanings(option).join("；") || ""))}</button>`).join("");
  document.querySelectorAll(".quiz-option").forEach(button => button.addEventListener("click", () => answerQuiz(button, answer)));
}
function answerQuiz(button, answer) { if (state.quizAnswered) return; state.quizAnswered = true; const correct = button.dataset.answer === answer.word; document.querySelectorAll(".quiz-option").forEach(item => { if (item.dataset.answer === answer.word) item.classList.add("correct"); }); if (!correct) { button.classList.add("wrong"); recordQuizMistake(answer); } markProgress(answer, correct ? "easy" : "hard"); const correctAnswer = state.direction === "zh-en" ? answer.word : meanings(answer).join("；"); const hint = document.getElementById("answer-hint"); hint.classList.remove("is-correct", "is-wrong"); hint.classList.add(correct ? "is-correct" : "is-wrong"); setText("answer-hint", correct ? "回答正确，即将进入下一题" : `正确答案：${correctAnswer}，即将进入下一题`); show("answer-hint"); schedulePostRatingRefresh(); state.quizAdvanceTimer = setTimeout(() => { state.quizAdvanceTimer = null; if (state.quizAnswered) next(); }, 900); }
function centerStudyPanel() { document.getElementById("study-panel")?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }); }
function centerSearchResults() { document.querySelector(".lookup-section")?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }); }
function centerStudyPanelAfterChange() { requestAnimationFrame(() => { centerStudyPanel(); scheduleCardFit(); window.setTimeout(scheduleCardFit, 360); }); }
function next() { if (state.quizAdvanceTimer) { clearTimeout(state.quizAdvanceTimer); state.quizAdvanceTimer = null; } if (state.mode !== "quiz" && currentWord() && !state.currentRated) { setText("answer-hint", "请先选择掌握程度（不认识 / 模糊 / 认识）"); show("answer-hint"); return; } if (state.mode === LOOP_REVIEW_MODE) { state.loopReviewReviewedCount += 1; if (state.position < state.queue.length - 1) { state.position += 1; } else { state.queue = shuffle(state.loopReviewWords); state.position = 0; } state.loopReviewQueue = state.queue; state.loopReviewPosition = state.position; state.revealed = false; state.quizAnswered = false; state.currentRated = false; state.loopReviewRevealed = false; state.loopReviewQuizAnswered = false; state.loopReviewCurrentRated = false; state.animateCard = true; renderCard(); centerStudyPanelAfterChange(); return; } if (state.position < state.queue.length - 1) { state.position += 1; state.revealed = false; state.quizAnswered = false; state.currentRated = false; state.animateCard = true; renderCard(); centerStudyPanelAfterChange(); } else { state.queue = []; renderCard(); } }
function reveal() { state.revealed = true; renderCard(); const definition = document.getElementById("definition"); definition.classList.remove("definition-flash"); requestAnimationFrame(() => { definition.classList.add("definition-flash"); centerStudyPanel(); scheduleCardFit(); window.setTimeout(scheduleCardFit, 360); }); }
function updateStats() { const words = allSelectedWords(); const entries = Object.values(state.progress); const now = Date.now(); const due = words.filter(w => { const progress = state.progress[w.word]; return progress?.due && progress.due <= now; }).length; const learned = todayLearnedCount(); const scored = entries.reduce((sum, p) => sum + p.correct + p.wrong, 0); const correct = entries.reduce((sum, p) => sum + p.correct, 0); setText("stat-learned", learned); setText("stat-due", due); setText("stat-accuracy", scored ? `${Math.round(correct / scored * 100)}%` : "0%"); setText("stat-total", words.length.toLocaleString()); const today = Math.min(learned, state.dailyTarget); setText("daily-count", today); setText("daily-target-label", state.dailyTarget); document.getElementById("daily-progress").style.width = `${Math.min(learned / state.dailyTarget * 100, 100)}%`; }
function renderResults() { const list = document.getElementById("result-list"); const query = state.search.trim().toLowerCase(); if (!query) { list.innerHTML = "<div class='result-row'><span class='result-meaning'>输入单词或中文释义开始查找</span></div>"; setText("result-count", ""); return; } const hits = allSelectedWords().filter(w => w.word.toLowerCase().includes(query) || meanings(w).some(m => m.toLowerCase().includes(query))).slice(0, 12); setText("result-count", `${hits.length} 条`); list.innerHTML = hits.length ? hits.map(w => `<button class="result-row" data-word="${escapeHtml(w.word)}"><span class="result-word">${escapeHtml(w.word)}</span><span class="result-meaning">${escapeHtml(meanings(w).join("；"))}</span><span class="result-source">${LIBRARIES[w.source].label}</span></button>`).join("") : "<div class='result-row'><span class='result-meaning'>没有找到匹配词条</span></div>"; list.querySelectorAll("button").forEach(button => button.addEventListener("click", () => { const match = selectedWordFor(button.dataset.word); if (match) { state.queue = [match]; state.position = 0; state.revealed = true; state.quizAnswered = false; state.currentRated = false; renderCard(); centerStudyPanelAfterChange(); } })); }
function escapeHtml(value) { return String(value).replace(/[&<>\"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\\": "&#92;", '"': "&quot;" }[char])); }

function localDateTimeValue(date) { const pad = value => String(value).padStart(2, "0"); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`; }
function setDefaultExportRange() { const now = new Date(); const start = new Date(now); start.setHours(0, 0, 0, 0); document.getElementById("export-start").value = localDateTimeValue(start); document.getElementById("export-end").value = localDateTimeValue(now); syncDateTimeDisplays(); }
function exportEvents() { const startValue = document.getElementById("export-start").value; const endValue = document.getElementById("export-end").value; const start = new Date(startValue).getTime(); const end = new Date(endValue).getTime(); if (!startValue || !endValue || Number.isNaN(start) || Number.isNaN(end) || start > end) return []; return state.events.filter(event => event.timestamp >= start && event.timestamp <= end).sort((a, b) => a.timestamp - b.timestamp); }
function ratingLabel(rating) { return ({ easy: "认识", mid: "模糊", hard: "不认识", skip: "跳过" })[rating] || rating; }
function eventRows(events = exportEvents()) { const byWord = new Map(); events.forEach(event => { const word = selectedWordFor(event.word, event.source); if (word) byWord.set(word.word, { word, rating: event.rating, timestamp: event.timestamp }); }); return [...byWord.values()]; }
function rowData(item) { const phrases = (item.word.phrases || []).map(phrase => `${phrase.phrase}：${phrase.translation}`); return { word: item.word.word, rating: ratingLabel(item.rating), meanings: meanings(item.word).join("；"), phrases: phrases.join("；") || "—" }; }
function filteredExportRows(rows) { const query = state.exportQuery.trim().toLowerCase(); return rows.filter(item => { if (!state.exportRatings.includes(item.rating)) return false; if (!query) return true; const row = rowData(item); return [row.word, row.meanings, row.phrases].join(" ").toLowerCase().includes(query); }); }
function renderExportPreview() {
  const events = exportEvents(); const rows = eventRows(events); const visibleRows = filteredExportRows(rows); const totalPages = Math.ceil(visibleRows.length / EXPORT_PAGE_SIZE); state.exportPage = totalPages ? Math.min(Math.max(1, state.exportPage), totalPages) : 1; const pageStart = (state.exportPage - 1) * EXPORT_PAGE_SIZE; const pageRows = visibleRows.slice(pageStart, pageStart + EXPORT_PAGE_SIZE);
  const hasFilters = state.exportQuery.trim() || state.exportRatings.length !== EXPORT_RATINGS.length; setText("export-summary", hasFilters ? `${events.length} 次学习，${visibleRows.length} 个匹配词` : `${events.length} 次学习，${rows.length} 个词`);
  const preview = document.getElementById("export-preview"); preview.innerHTML = pageRows.length ? pageRows.map(item => { const row = rowData(item); return `<tr><td>${escapeHtml(row.word)}</td><td>${escapeHtml(row.rating)}</td><td>${escapeHtml(row.meanings)}</td><td>${escapeHtml(row.phrases)}</td></tr>`; }).join("") : "<tr><td colspan=\"4\">所选条件下没有学习记录</td></tr>";
  setText("export-page-info", totalPages ? `第 ${state.exportPage} / ${totalPages} 页 · 每页 ${EXPORT_PAGE_SIZE} 条` : "第 0 / 0 页"); const pageInput = document.getElementById("export-page-input"); pageInput.value = String(state.exportPage); pageInput.max = String(Math.max(1, totalPages)); document.getElementById("export-prev").disabled = !totalPages || state.exportPage <= 1; document.getElementById("export-next").disabled = !totalPages || state.exportPage >= totalPages;
}
function csvCell(value) { return `"${String(value).replace(/"/g, '""')}"`; }
function exportCsv() { const rows = filteredExportRows(eventRows()).map(rowData); if (!rows.length) { setStatus("当前筛选范围没有记录", false); return; } const header = ["词汇", "掌握程度", "释义", "常用短语"]; const content = String.fromCharCode(0xfeff) + [header, ...rows.map(row => [row.word, row.rating, row.meanings, row.phrases])].map(row => row.map(csvCell).join(",")).join(String.fromCharCode(13, 10)); const blob = new Blob([content], { type: "text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `ELP-学习词汇-${todayKey()}.csv`; link.click(); URL.revokeObjectURL(url); setStatus(`已导出 ${rows.length} 个词`); }
function setExportPage(page) { const totalPages = Math.ceil(filteredExportRows(eventRows()).length / EXPORT_PAGE_SIZE); state.exportPage = totalPages ? Math.min(Math.max(1, Math.round(Number(page) || 1)), totalPages) : 1; renderExportPreview(); }

document.querySelectorAll("[data-library]").forEach(input => input.addEventListener("change", () => { state.selected = [...document.querySelectorAll("[data-library]:checked")].map(item => item.dataset.library); rebuildSelectedWordIndex(); syncWeightControls(); refreshQueue(); updateStats(); renderResults(); renderQuizMistakes(); }));
document.querySelectorAll("[data-weight-library]").forEach(input => input.addEventListener("input", event => { cancelWeightAnimation(); state.weights[event.target.dataset.weightLibrary] = Number(event.target.value); state.weightPreset = "custom"; syncWeightControls(); }));
document.querySelectorAll("[data-weight-library]").forEach(input => input.addEventListener("change", () => refreshQueue()));
document.querySelectorAll("[data-preset]").forEach(button => button.addEventListener("click", () => applyWeightPreset(button.dataset.preset)));
document.getElementById("save-custom-weight").addEventListener("click", saveCurrentCustomWeights);
document.querySelectorAll("[data-mode]").forEach(button => button.addEventListener("click", () => { const nextMode = button.dataset.mode; if (state.mode === LOOP_REVIEW_MODE && nextMode !== LOOP_REVIEW_MODE) saveLoopReviewSession(); document.querySelectorAll("[data-mode]").forEach(item => item.classList.remove("active")); button.classList.add("active"); state.mode = nextMode; setText("mode-title", modeTitle(state.mode)); syncLoopReviewControls(); if (state.mode === LOOP_REVIEW_MODE) { if (!restoreLoopReviewSession()) applyLoopReviewRange(); } else refreshQueue(); }));
document.querySelectorAll("[data-direction]").forEach(button => button.addEventListener("click", () => { state.direction = button.dataset.direction; saveDirection(); syncDirectionButtons(); state.revealed = false; state.quizAnswered = false; renderCard(); }));
function commitDailyTarget(event) { applyDailyTarget(event.target.value); refreshQueue(); updateStats(); }
document.getElementById("daily-target").addEventListener("change", commitDailyTarget); document.getElementById("daily-target").addEventListener("blur", commitDailyTarget);
document.getElementById("start-loop-review").addEventListener("click", applyLoopReviewRange);
document.querySelectorAll("[data-datetime-target]").forEach(button => button.addEventListener("click", () => openDateTimeDialog(button.dataset.datetimeTarget)));
document.getElementById("loop-review-datetime-confirm").addEventListener("click", confirmDateTimeDialog);
document.getElementById("loop-review-datetime-cancel").addEventListener("click", closeDateTimeDialog);
document.getElementById("loop-review-datetime-close").addEventListener("click", closeDateTimeDialog);
function markLoopReviewRangeTouched() { state.loopReviewRangeTouched = true; setText("loop-review-status", "时间范围已修改，请点击“确定时间范围并开始”。"); }
document.getElementById("theme-toggle").addEventListener("click", () => { state.theme = state.theme === "night" ? "day" : "night"; saveTheme(); syncTheme(); });
document.getElementById("export-learning-data").addEventListener("click", exportLearningData);
document.getElementById("import-learning-data").addEventListener("click", () => document.getElementById("learning-data-file").click());
document.getElementById("learning-data-file").addEventListener("change", event => { const file = event.target.files?.[0]; importLearningData(file); event.target.value = ""; });
document.getElementById("reveal-button").addEventListener("click", reveal); document.getElementById("retry-load").addEventListener("click", loadData); document.querySelectorAll("[data-rating]").forEach(button => button.addEventListener("click", () => { markProgress(currentWord(), button.dataset.rating); next(); schedulePostRatingRefresh(); }));
document.getElementById("word-search-form").addEventListener("submit", event => { event.preventDefault(); centerSearchResults(); }); document.getElementById("search-input").addEventListener("input", event => { state.search = event.target.value; renderResults(); });
document.getElementById("export-refresh").addEventListener("click", () => { state.exportPage = 1; renderExportPreview(); }); document.getElementById("export-csv").addEventListener("click", exportCsv); document.getElementById("export-start").addEventListener("change", () => { state.exportPage = 1; renderExportPreview(); }); document.getElementById("export-end").addEventListener("change", () => { state.exportPage = 1; renderExportPreview(); }); document.getElementById("export-search").addEventListener("input", event => { state.exportQuery = event.target.value; state.exportPage = 1; renderExportPreview(); }); document.querySelectorAll("[data-export-rating]").forEach(input => input.addEventListener("change", () => { state.exportRatings = [...document.querySelectorAll("[data-export-rating]:checked")].map(item => item.value); state.exportPage = 1; renderExportPreview(); })); document.getElementById("export-prev").addEventListener("click", () => setExportPage(state.exportPage - 1)); document.getElementById("export-next").addEventListener("click", () => setExportPage(state.exportPage + 1)); document.getElementById("export-page-go").addEventListener("click", () => setExportPage(document.getElementById("export-page-input").value)); document.getElementById("export-page-input").addEventListener("keydown", event => { if (event.key === "Enter") setExportPage(event.target.value); });
function clearLearningData() { if (!confirm("确定清空本机学习记录吗？此操作不可撤销，建议先导出学习数据。")) return; state.progress = {}; state.events = []; state.quizMistakes = {}; saveProgress(); saveEvents(); saveQuizMistakes(); refreshQueue(); updateStats(); renderQuizMistakes(); renderExportPreview(); setDataBackupStatus("学习记录已清空"); }
document.getElementById("clear-learning-data").addEventListener("click", clearLearningData);
document.addEventListener("keydown", event => { if (event.target.matches("input")) return; if (event.code === "Space") { event.preventDefault(); if (!state.revealed) reveal(); } if (event.key === "Enter" && state.revealed) next(); if (state.revealed && state.mode !== "quiz" && ["1", "2", "3"].includes(event.key)) { markProgress(currentWord(), ({ "1": "hard", "2": "mid", "3": "easy" })[event.key]); next(); schedulePostRatingRefresh(); } });
window.addEventListener("resize", scheduleCardFit);
loadData();
