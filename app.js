import { createBackupMergeUI } from "./backup-merge-ui.mjs";
import { recoverUnifiedRestore, writeUnifiedRestore } from "./unified-restore.mjs";
import { refreshStarMapMembers, renamePrivateStarEntry, previewPrivateStarRename, starWordKey } from "./star-map.mjs";
import { openStarMapStore } from "./star-map-store.mjs";
import { createStarLinkUI } from "./star-link-ui.mjs";
import { captureLookupSession, restoreLookupSession } from "./learning-session.mjs";
import { spellingCandidates as findSpellingCandidates, missingSpellingPositions, normalizedSpelling, isSpellingCorrect } from "./spelling.mjs";
import { buildBackupPayload as createBackupPayload, normalizeBackupData } from "./backup-format.mjs";
import { buildMergePlan as createMergePlan } from "./backup-merge.mjs";
import { shuffle, weightedSample as sampleWeighted, queueDirectionList as makeQueueDirectionList, preserveQueueDirections as keepQueueDirections } from "./learning-queue.mjs";
import { LOOP_REVIEW_MODE, normalizeEventList, progressStorageKey, normalizeProgressMap } from "./learning-records.mjs";
import { LIBRARIES, DICT_FILES, ETYMOLOGY_FILES, PHONETIC_FILES, INITIAL_LIBRARY, CORE_LIBRARY_FILES, WEIGHT_PRESETS, matchingWeightPreset, mergeLibraryEntries, loadBuiltInLibrary, queryVocabulary } from "./vocabulary.mjs";
import { privateWordKey, splitPrivateValues, privatePairList, normalizePrivateWord, normalizePrivateWordList, parsePrivateTabular, parsePrivateJson } from "./private-words.mjs";
import { uniqueBy, normalizeMeaning, normalizeSearchText, searchFields, matchingSearchSources, matchedSearchEntries } from "./search.mjs";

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
const THEME_KEY = "elp-theme-v1";
const WEIGHTS_KEY = "elp-library-weights-v1";
const CUSTOM_WEIGHTS_KEY = "elp-library-custom-weights-v1";
const PRIVATE_WORDS_KEY = "elp-private-words-v1";
const RESTORE_JOURNAL_KEY = "elp-restore-journal-v1";
const STAR_PRIVATE_JOURNAL_KEY = "elp-star-private-journal-v1";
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
  const allowedKeys = [STORAGE_KEY, EVENTS_KEY, QUIZ_MISTAKES_KEY, LINEAGE_KEY, PRIVATE_WORDS_KEY, TARGET_KEY, DIRECTION_KEY, DIRECTION_RATIO_KEY, THEME_KEY, WEIGHTS_KEY, CUSTOM_WEIGHTS_KEY];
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
    throw new Error(`写入失败，原数据已恢复：${error.message}`);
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
const state = { data: {}, phonetics: {}, selected: ["cet6", "postgrad", "toefl", "sat"], selectedWords: [], selectedWordByKey: new Map(), selectedWordByWord: new Map(), searchIndex: [], mode: "learn", direction: loadDirection(), theme: loadTheme(), weights: loadWeights(), customWeights: loadCustomWeights(), weightPreset: "custom", weightAnimation: null, queue: [], position: 0, lookupContext: null, loopReviewWords: [], loopReviewRangeTouched: false, activeDateTimeTarget: "", loopReviewQueue: [], loopReviewPosition: 0, loopReviewReviewedCount: 0, loopReviewActive: false, loopReviewRevealed: false, loopReviewQuizAnswered: false, loopReviewCurrentRated: false, revealed: false, quizAnswered: false, currentRated: false, quizAdvanceTimer: null, animateCard: false, search: "", searchExact: false, searchLogic: "all", searchPage: 1, exportQuery: "", exportRatings: [...EXPORT_RATINGS], exportPage: 1, exportEndAuto: true, deviceId: loadDeviceId(), parentBackupIds: loadParentBackupIds(), progress: loadProgress(), events: loadEvents(), quizMistakes: loadQuizMistakes(), dailyTarget: loadDailyTarget() };
const librarySearchIndexCache = new Map();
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
function loadTheme() { return localStorage.getItem(THEME_KEY) === "night" ? "night" : "day"; }
function loadWeights() { try { const saved = JSON.parse(localStorage.getItem(WEIGHTS_KEY)); return Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Number.isFinite(Number(saved?.[id])) ? Math.min(100, Math.max(0, Number(saved[id]))) : 25])); } catch { return { ...WEIGHT_PRESETS.equal }; } }
function loadCustomWeights() { try { const saved = JSON.parse(localStorage.getItem(CUSTOM_WEIGHTS_KEY)); if (!saved || typeof saved !== "object") return null; return Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Number.isFinite(Number(saved[id])) ? Math.min(100, Math.max(0, Number(saved[id]))) : 25])); } catch { return null; } }
function saveProgress() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress)); }
function saveEvents() { localStorage.setItem(EVENTS_KEY, JSON.stringify(state.events)); }
function saveQuizMistakes() { localStorage.setItem(QUIZ_MISTAKES_KEY, JSON.stringify(state.quizMistakes)); }
function saveDailyTarget() { localStorage.setItem(TARGET_KEY, String(state.dailyTarget)); }
function saveDirection() { localStorage.setItem(DIRECTION_KEY, state.direction); }
function saveDirectionRatio() { localStorage.setItem(DIRECTION_RATIO_KEY, String(state.directionRatio)); }
function saveTheme() { localStorage.setItem(THEME_KEY, state.theme); }
function saveWeights() { localStorage.setItem(WEIGHTS_KEY, JSON.stringify(state.weights)); }
function saveCustomWeights() { localStorage.setItem(CUSTOM_WEIGHTS_KEY, JSON.stringify(state.customWeights)); }
function setDataBackupStatus(text, good = true) { const element = document.getElementById("data-backup-status"); if (element) { element.textContent = text; element.style.color = good ? "var(--muted)" : "var(--red)"; } }
function loadPrivateWords() { return normalizePrivateWordList(readJsonStorage(PRIVATE_WORDS_KEY) || []); }
const backupStorageKeys = [STORAGE_KEY, EVENTS_KEY, QUIZ_MISTAKES_KEY, LINEAGE_KEY, PRIVATE_WORDS_KEY, TARGET_KEY, DIRECTION_KEY, DIRECTION_RATIO_KEY, THEME_KEY, WEIGHTS_KEY, CUSTOM_WEIGHTS_KEY];
function backupStorageSnapshot() { return backupStorageKeys.map(key => [key, localStorage.getItem(key)]); }
function assertBackupSnapshot(snapshot) { if (snapshot && snapshot.some(([key, value]) => localStorage.getItem(key) !== value)) throw new Error("本机数据已在预览期间变化，请重新选择文件生成预览。"); }
async function buildBackupPayload(checkpoint = true) {
  return withDataWriteLock(async () => {
    requireStarStore();
    if (localStorage.getItem(RESTORE_JOURNAL_KEY) || localStorage.getItem(STAR_PRIVATE_JOURNAL_KEY)) throw new Error("上次数据恢复尚未完成，请重新打开页面。");
    if (localStorage.getItem(PRIVATE_WORDS_KEY) !== state.privateStorageRaw) throw new Error("自建词库已在其他页面变化，请重新打开页面后备份。");
    if (JSON.stringify(loadProgress()) !== JSON.stringify(state.progress) || JSON.stringify(loadEvents()) !== JSON.stringify(state.events)) throw new Error("学习记录已在其他页面变化，请重新打开页面后备份或合并。");
    if (checkpoint) {
      const current = await starStore.read(), backup = await starStore.backup();
      let revision = backup.history.find(item => item.id === current.headRevisionId);
      while (revision && revision.details?.privateWordsAfter === undefined && revision.parents.length) revision = backup.history.find(item => item.id === revision.parents[0]);
      if (JSON.stringify(revision?.details?.privateWordsAfter) !== JSON.stringify(state.privateWords)) {
        state.starRecord = await starStore.commit(current.headRevisionId, graph => graph, { details: { kind: "private-checkpoint", privateWordsAfter: structuredClone(state.privateWords) } });
        starUi?.summary(state.starRecord);
      }
    }
    return createBackupPayload(state, makeId, await starStore.backup());
  });
}
async function writeBackupEntries(entries, starMap, expectedHead, privateWords) {
  if (!starMap) return writeRestorableEntries(entries);
  try {
    state.starRecord = await writeUnifiedRestore(starStore, expectedHead, starMap, entries, { kind: "unified-restore", privateWordsAfter: structuredClone(privateWords) });
    starUi?.summary(state.starRecord);
  } catch (error) {
    if (error.recoveryRequired) { restoreBlocked = true; document.body.inert = true; alert("统一恢复尚未完成，请勿继续操作；释放存储空间后重新打开页面恢复。"); }
    throw error;
  }
}
function buildMergePlan(payload) { return createMergePlan(state, payload); }
async function applyMergedRecords(plan) {
  const parentBackupIds = [...new Set([...state.parentBackupIds, ...plan.parentBackupIds, ...(plan.backupId ? [plan.backupId] : [])])].slice(-8);
  await withDataWriteLock(async () => {
    assertBackupSnapshot(plan.localSnapshot);
    if ((await starStore.read()).headRevisionId !== plan.expectedHead) throw new Error("星图已在预览期间变化，请重新生成预览。");
    await writeBackupEntries([[STORAGE_KEY, JSON.stringify(plan.progress)], [EVENTS_KEY, JSON.stringify(plan.events)], [QUIZ_MISTAKES_KEY, JSON.stringify(plan.quizMistakes)], [LINEAGE_KEY, JSON.stringify(parentBackupIds)], [PRIVATE_WORDS_KEY, JSON.stringify(plan.privateWords)]], plan.starMap, plan.expectedHead, plan.privateWords);
  });
  state.privateStorageRaw = localStorage.getItem(PRIVATE_WORDS_KEY);
  clearLookupContext(); state.progress = plan.progress; state.events = plan.events; state.quizMistakes = plan.quizMistakes; state.privateWords = plan.privateWords; state.data.private = state.privateWords; state.parentBackupIds = parentBackupIds;
  rebuildSelectedWordIndex(); updateLibraryCounts(); renderPrivateWordList();
  state.queue = []; state.position = 0; state.loopReviewQueue = []; state.loopReviewPosition = 0; state.loopReviewReviewedCount = 0; state.loopReviewActive = false; state.revealed = false; state.quizAnswered = false; state.currentRated = false;
  refreshQueue(); updateStats(); renderQuizMistakes(); renderExportPreview();
}
let mergeBusy = false;
const mergeGraphUI = createBackupMergeUI(document.getElementById("merge-star-preview"), ready => { document.getElementById("merge-confirm").disabled = !ready; });
function openMergePreview(file) {
  if (!file) return;
  state.pendingMerge = null;
  if (file.size > 25 * 1024 * 1024) { setDataBackupStatus("备份文件超过 25 MB，未合并", false); return; }
  file.text().then(async text => {
    const raw = JSON.parse(text), payload = normalizeBackupData(raw);
    const local = await buildBackupPayload(false);
    const plan = { ...buildMergePlan(payload), localSnapshot: backupStorageSnapshot(), expectedHead: local.records.starMap.record.headRevisionId };
    mergeGraphUI.prepare(local.records.starMap, payload.starMap, state.privateWords, payload.privateWords);
    state.pendingMerge = plan;
    setText("merge-preview-summary", `本机独有 ${plan.currentOnly.toLocaleString()} 条，文件独有 ${plan.incomingOnly.toLocaleString()} 条，共同 ${plan.sharedEvents.toLocaleString()} 条；合并后 ${plan.events.length.toLocaleString()} 条学习记录；星图与自建词以以下预览选择为准。`);
    setText("merge-preview-duplicates", plan.sharedEvents.toLocaleString()); setText("merge-preview-id-conflicts", plan.idConflicts.toLocaleString()); setText("merge-preview-time-conflicts", plan.tiedWords.toLocaleString()); setText("merge-preview-legacy", plan.legacyWords.toLocaleString());
    const warnings = [];
    if (Number(raw.version) < 3) warnings.push("旧备份没有星图字段，本机星图会保留；自建词不能据此自动推断删除。仅 v1 的旧事件需要迁移编号。");
    if (plan.idConflicts) warnings.push(`${plan.idConflicts} 条事件使用了相同编号但内容不同；合并会保留两份内容，并为导入冲突生成稳定编号。`);
    if (plan.tiedWords) warnings.push(`${plan.tiedWords} 个词存在同一时间的多条事件，无法还原真实先后；最终状态按设备编号和事件编号固定排序。`);
    if (plan.legacyWords) warnings.push(`${plan.legacyWords} 个词含有无法由事件完整解释的旧汇总；分支重叠部分按较大计数保留，不累加。`);
    setText("merge-preview-warnings", warnings.length ? warnings.join(" ") : "两份事件可按编号合并。设置保留本设备当前值；确认后会先下载当前备份。");
    document.getElementById("merge-preview-warnings").classList.toggle("has-warning", warnings.length > 0);
    document.getElementById("merge-dialog").showModal();
  }).catch(error => setDataBackupStatus(error.message || "无法读取备份文件", false));
}
document.getElementById("merge-dialog").addEventListener("cancel", event => { if (mergeBusy) event.preventDefault(); });
document.getElementById("merge-dialog").addEventListener("close", () => { state.pendingMerge = null; });
async function confirmMerge() {
  const plan = state.pendingMerge; if (!plan || mergeBusy) return;
  const quizPaused = beginBackupOperation();
  mergeBusy = true; document.getElementById("merge-dialog").inert = true;
  try {
    const resolution = mergeGraphUI.finish();
    assertBackupSnapshot(plan.localSnapshot);
    if ((await starStore.read()).headRevisionId !== plan.expectedHead) throw new Error("星图已在预览期间变化，请重新生成预览。");
    const safetyBackup = await buildBackupPayload(false); downloadBackup(safetyBackup);
    const completedPlan = { ...plan, ...resolution, parentBackupIds: [...new Set([...state.parentBackupIds, ...plan.parentBackupIds, safetyBackup.metadata.backupId, ...(plan.backupId ? [plan.backupId] : [])])] };
    await applyMergedRecords(completedPlan); setDataBackupStatus(`合并完成：${completedPlan.events.length.toLocaleString()} 条记录、${completedPlan.privateWords.length.toLocaleString()} 个自建词条；星图已按预览处理`);
    state.pendingMerge = null; document.getElementById("merge-dialog").close();
  } catch (error) { setDataBackupStatus(error.message || "合并失败，当前记录未改变", false); }
  finally { mergeBusy = false; document.getElementById("merge-dialog").inert = false; endBackupOperation(quizPaused); }
}
async function exportLearningData() {
  if (backupOperationBusy) { setDataBackupStatus("正在恢复，请稍候再导出。", false); return; }
  try { const payload = await buildBackupPayload(); downloadBackup(payload); state.parentBackupIds = [payload.metadata.backupId]; saveParentBackupIds(); setDataBackupStatus("已导出统一 v3 备份：学习记录、自建词、偏好和星图完整历史。"); }
  catch (error) { setDataBackupStatus(error.message || "备份失败，未生成不完整文件。", false); }
}

function downloadBackup(payloadObject) { const payload = JSON.stringify(payloadObject, null, 2); const blob = new Blob([payload], { type: "application/json;charset=utf-8" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `ELP-学习数据-${todayKey()}.json`; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url); return payloadObject.metadata.backupId; }
async function importLearningData(file) {
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) { setDataBackupStatus("备份文件超过 25 MB，未导入", false); return; }
  if (backupOperationBusy) { setDataBackupStatus("正在写入备份，请稍候。", false); return; }
  let operationStarted = false, quizPaused = false;
  try {
    const payload = normalizeBackupData(JSON.parse(await file.text()));
    const previewHead = (await starStore.read()).headRevisionId, snapshot = backupStorageSnapshot();
    const graphSummary = payload.starMap ? `星图会被完整覆盖为文件中的 ${payload.starMap.record.graph.groups.length} 个词群、${payload.starMap.record.graph.links.length} 条链接（空图也会覆盖）。` : "旧备份没有星图，本机星图保留。";
    if (!confirm(`导入会覆盖当前学习记录、自建词及偏好。${graphSummary} 确认前请保留备份；将先下载当前统一安全备份。确定继续吗？`)) return;
    quizPaused = beginBackupOperation(); operationStarted = true;
    downloadBackup(await buildBackupPayload(false));
    const entries = [[STORAGE_KEY, JSON.stringify(payload.progress)], [EVENTS_KEY, JSON.stringify(payload.events)], [QUIZ_MISTAKES_KEY, JSON.stringify(payload.quizMistakes)], [LINEAGE_KEY, JSON.stringify(payload.parentBackupIds)], [TARGET_KEY, String(payload.dailyTarget)], [DIRECTION_KEY, payload.direction], [DIRECTION_RATIO_KEY, String(payload.directionRatio)], [THEME_KEY, payload.theme], [WEIGHTS_KEY, JSON.stringify(payload.weights)], [CUSTOM_WEIGHTS_KEY, JSON.stringify(payload.customWeights)]];
    if (payload.privateWords) entries.unshift([PRIVATE_WORDS_KEY, JSON.stringify(payload.privateWords)]);
    await withDataWriteLock(async () => {
      assertBackupSnapshot(snapshot);
      if ((await starStore.read()).headRevisionId !== previewHead) throw new Error("星图已在确认期间变化，未导入。请重新选择文件。");
      await writeBackupEntries(entries, payload.starMap, previewHead, payload.privateWords || state.privateWords);
    });
    state.privateStorageRaw = localStorage.getItem(PRIVATE_WORDS_KEY);
    clearLookupContext(); state.progress = payload.progress; state.events = payload.events; state.quizMistakes = payload.quizMistakes; if (payload.privateWords) { state.privateWords = payload.privateWords; state.data.private = state.privateWords; } state.selected = payload.selected; state.mode = payload.mode; state.direction = payload.direction; state.directionRatio = payload.directionRatio; state.theme = payload.theme; state.dailyTarget = payload.dailyTarget; state.weights = payload.weights; state.customWeights = payload.customWeights; state.weightPreset = payload.weightPreset; state.parentBackupIds = payload.parentBackupIds;
    document.querySelectorAll("[data-library]").forEach(input => { input.checked = state.selected.includes(input.dataset.library); });
    document.querySelectorAll("[data-mode]").forEach(button => button.classList.toggle("active", button.dataset.mode === state.mode));
    setText("mode-title", modeTitle(state.mode)); syncLoopReviewControls();
    state.queue = []; state.position = 0; state.loopReviewQueue = []; state.loopReviewPosition = 0; state.loopReviewReviewedCount = 0; state.loopReviewActive = false; state.revealed = false; state.quizAnswered = false; state.currentRated = false; state.exportPage = 1; state.exportQuery = ""; document.getElementById("export-search").value = "";
    rebuildSelectedWordIndex(); updateLibraryCounts(); renderPrivateWordList(); applyDailyTarget(state.dailyTarget, false); syncDirectionButtons(); syncTheme(); syncWeightControls(); setDefaultLoopReviewRange(); if (state.mode === LOOP_REVIEW_MODE) applyLoopReviewRange(); else refreshQueue(); updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview(); setDataBackupStatus(`已导入 ${Object.keys(state.progress).length} 个词条、${state.events.length} 条记录和 ${state.privateWords.length} 个自建词`);
  } catch (error) { setDataBackupStatus(error.message || "导入失败，请选择 ELP 导出的 JSON 文件", false); }
  finally { if (operationStarted) endBackupOperation(quizPaused); }
}
function librarySearchIndexFor(id) {
  const entries = state.data[id] || [];
  const cached = librarySearchIndexCache.get(id);
  if (cached?.entries === entries) return cached;
  const words = entries.map(entry => ({ ...entry, source: id }));
  const index = { entries, words, searchIndex: words.map(word => ({ word, fields: searchFields(word) })) };
  librarySearchIndexCache.set(id, index);
  return index;
}
function rebuildSelectedWordIndex() {
  const indexes = state.selected.map(librarySearchIndexFor);
  state.selectedWords = indexes.flatMap(index => index.words);
  state.selectedWordByKey = new Map(state.selectedWords.map(word => [`${word.source}:${word.word}`, word]));
  state.selectedWordByWord = new Map();
  state.selectedWords.forEach(word => { if (!state.selectedWordByWord.has(word.word)) state.selectedWordByWord.set(word.word, word); });
  state.searchIndex = indexes.flatMap(index => index.searchIndex);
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
  saveLookupContext();
  const direction = currentDirection();
  state.queue = [word]; state.position = 0; state.revealed = true; state.quizAnswered = false; state.currentRated = false;
  state.queueDirections = [direction];
  renderCard(); centerStudyPanelAfterChange();
}
function returnToLearningQueue() {
  const restored = restoreLookupSession(state.lookupContext, queueDirectionList);
  if (!restored) return;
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
function syncDateTimeDisplays() {
  ["loop-review-start", "loop-review-end", "export-start", "export-end", "spelling-learned-start", "spelling-learned-end"].forEach(id => {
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
  if (state.activeDateTimeTarget === "export-end") state.exportEndAuto = false;
  if (state.activeDateTimeTarget === "spelling-learned-end") state.spellingEndAuto = false;
  target.value = localDateTimeValue(result);
  syncDateTimeDisplays();
  if (state.activeDateTimeTarget.startsWith("loop-review-")) markLoopReviewRangeTouched();
  const refreshSpelling = state.activeDateTimeTarget.startsWith("spelling-learned-");
  closeDateTimeDialog();
  if (refreshSpelling && state.mode === "spelling" && state.spellingScope === "learned") refreshQueue();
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
  if (!endInput.value || (refreshEnd && !state.loopReviewRangeTouched)) endInput.value = localDateTimeValue(new Date(end.getTime() + 60000));
  syncDateTimeDisplays();
}
function setDefaultSpellingDateRange() {
  const startInput = document.getElementById("spelling-learned-start");
  const endInput = document.getElementById("spelling-learned-end");
  if (!startInput || !endInput) return;
  const recordedTimestamps = state.events
    .map(event => Number(event.timestamp))
    .filter(Number.isFinite);
  Object.values(state.progress).forEach(progress => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(progress.last || "");
    if (match) recordedTimestamps.push(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime());
  });
  recordedTimestamps.sort((a, b) => a - b);
  if (!startInput.value) startInput.value = localDateTimeValue(new Date(recordedTimestamps[0] ?? Date.now()));
  if (!endInput.value || state.spellingEndAuto) endInput.value = localDateTimeValue(new Date(Date.now() + 60000));
  syncDateTimeDisplays();
}
function spellingDateRange() {
  const startValue = document.getElementById("spelling-learned-start")?.value || "";
  const endValue = document.getElementById("spelling-learned-end")?.value || "";
  const start = new Date(startValue).getTime();
  const end = new Date(endValue).getTime();
  if (!startValue || !endValue || !Number.isFinite(start) || !Number.isFinite(end) || start > end) return null;
  return { start, end, startDate: startValue.slice(0, 10), endDate: endValue.slice(0, 10) };
}
function syncLoopReviewControls() { show("loop-review-controls", state.mode === LOOP_REVIEW_MODE); }
function syncSpellingControls() {
  show("spelling-controls", state.mode === "spelling");
  show("spelling-learned-range", state.mode === "spelling" && state.spellingScope === "learned");
  document.querySelectorAll("[data-spelling-scope]").forEach(button => {
    const active = button.dataset.spellingScope === state.spellingScope;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.querySelectorAll("[data-spelling-kind]").forEach(button => {
    const active = button.dataset.spellingKind === state.spellingKind;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}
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
  state.data.cet6 = (state.data.cet6 || []).map(entry => {
    const etymology = entries[String(entry.word || "").trim().toLowerCase()];
    return etymology ? { ...entry, ...etymology } : entry;
  });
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
  const delay = rating === "easy" ? 7 : rating === "mid" ? 2 : 0;
  const key = progressStorageKey(word.source, word.word);
  delete state.progress[progressStorageKey("", word.word)];
  state.progress[key] = { word: word.word, source: word.source, seen: old.seen + 1, correct: old.correct + (rating === "easy" ? 1 : 0), wrong: old.wrong + (rating === "easy" || rating === "skip" ? 0 : 1), skipped: old.skipped + (rating === "skip" ? 1 : 0), due: now + delay * 86400000, last: todayKey(), rating };
  state.events.push({ eventId: makeId("event"), timestamp: now, word: word.word, source: word.source, rating, mode: state.mode, localDay: todayKey(), timezoneOffsetMinutes: -new Date().getTimezoneOffset(), deviceId: state.deviceId });
  state.currentRated = true;
  syncExportEndToNow(now);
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
function syncTheme() { document.body.dataset.theme = state.theme; const button = document.getElementById("theme-toggle"); button.textContent = state.theme === "night" ? "日间模式" : "夜间模式"; button.title = state.theme === "night" ? "切换日间模式" : "切换夜间模式"; }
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
  updateLibraryCounts(); applyDailyTarget(state.dailyTarget); syncDirectionButtons(); syncTheme(); syncWeightControls(); setDefaultLoopReviewRange(); setDefaultSpellingDateRange(); syncLoopReviewControls();
  if (!document.getElementById("export-start").value) setDefaultExportRange();
  refreshQueue(); updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview();
}
async function loadSupplementData() {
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
  dictionaryResults.filter(Boolean).forEach(({ id, entries }) => {
    state.data[id] = mergeLibraryEntries([...(state.data[id] || []), ...entries]);
  });
  state.builtInSupplementIndexReady = true;
  starUi?.refresh();
  rebuildLoadedWordIndex();
  updateLibraryCounts();
  updateLibraryLoadStatus(true);
  updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview(); renderCard();

  try {
    const response = await fetchWithTimeout(ETYMOLOGY_FILES.cet6);
    if (response.ok) applyEtymologyEntries(await response.json());
  } catch (error) { console.warn(`Optional etymology supplement unavailable: ${ETYMOLOGY_FILES.cet6}`, error); }
  try { await loadPhonetics(); } catch (error) { console.warn("Optional phonetics unavailable", error); }
  rebuildLoadedWordIndex();
  updateLibraryLoadStatus(true);
  updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview(); renderCard();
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
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const beforeWorkerControl = !navigator.serviceWorker?.controller;
  try {
    const response = await fetch(file, { signal: controller.signal });
    // The first page can finish loading its dictionaries before a worker takes
    // control. Preserve those responses too, without waiting for a second visit.
    if (beforeWorkerControl && response.ok && file.startsWith("data/") && "caches" in window) {
      try { await (await caches.open(RUNTIME_DATA_CACHE_NAME)).put(new URL(file, window.location.href).href, response.clone()); }
      catch (error) { console.warn(`Offline cache unavailable: ${file}`, error); }
    }
    return response;
  } finally { window.clearTimeout(timer); }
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
          }
        } catch { /* Optional phonetic rows can be skipped safely. */ }
      });
    } catch { /* Missing optional phonetic files do not block startup. */ }
  }));
}
function spellingCandidates() {
  const learned = state.spellingScope === "learned";
  if (learned) setDefaultSpellingDateRange();
  const range = learned ? spellingDateRange() : null;
  const result = findSpellingCandidates(learned ? (range ? allVocabularyWords() : []) : allSelectedWords(), state.events, progressFor, state.spellingScope, range);
  state.spellingRangeValid = result.valid;
  return result.words;
}
function refreshSpellingQueue() {
  const candidates = spellingCandidates();
  const unpracticedToday = candidates.filter(word => progressFor(word).last !== todayKey());
  const eligible = unpracticedToday.length ? unpracticedToday : candidates;
  state.spellingAvailableCount = candidates.length;
  state.queue = weightedSample(eligible, Math.min(state.dailyTarget, eligible.length));
  state.queueDirections = state.queue.map(() => "zh-en");
  state.position = 0;
  state.revealed = false;
  state.quizAnswered = false;
  state.currentRated = false;
  state.spellingAttempt = null;
  renderCard();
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
function spellingAttemptFor(word) {
  if (!word) return null;
  const key = `${word.source}:${word.word}`;
  if (state.spellingAttempt?.key === key) {
    if (state.spellingKind === "partial" && !state.spellingAttempt.missing.length) state.spellingAttempt.missing = missingSpellingPositions(word);
    return state.spellingAttempt;
  }
  const missing = state.spellingKind === "partial" ? missingSpellingPositions(word) : [];
  state.spellingAttempt = { key, missing, input: "", fuzzy: false, locked: false, result: "" };
  return state.spellingAttempt;
}
function renderSpellingCard() {
  const word = currentWord();
  const total = state.queue.length;
  syncSpellingControls();
  setText("queue-label", "拼写练习");
  setText("queue-count", word ? `${state.position + 1} / ${total}` : "0 / 0");
  show("lookup-return", false);
  show("quiz-options", false);
  if (!word) {
    show("study-card", false);
    show("empty-state");
    const noCandidates = state.spellingAvailableCount === 0;
    const noLearnedWords = noCandidates && state.spellingScope === "learned";
    setText("empty-title", !state.spellingRangeValid ? "时间范围无效" : noLearnedWords ? "没有符合时间范围的已学词汇" : noCandidates ? "没有可练习的未学词汇" : "本轮拼写完成");
    setText("empty-description", !state.spellingRangeValid ? "请检查已学词汇的开始日期和结束日期。" : noLearnedWords ? "调整学习时间范围，或先学习一些词汇。" : noCandidates ? "勾选还有未学词汇的词库后即可继续。" : "可以重新抽取一组词继续练习。");
    show("continue-learning", false);
    show("continue-spelling", !noCandidates);
    return;
  }
  show("continue-learning", false);
  show("continue-spelling", false);
  show("study-panel");
  show("study-card");
  show("empty-state", false);
  show("standard-card-content", false);
  show("spelling-card-content");
  const card = document.getElementById("study-card");
  card.classList.toggle("word-transition", state.animateCard);
  state.animateCard = false;
  setText("word-level", LIBRARIES[word.source].label);
  setText("word-index", String(state.position + 1).padStart(2, "0"));
  setText("spelling-meaning", meanings(word).join("；") || "暂无释义");
  const attempt = spellingAttemptFor(word);
  const partial = state.spellingKind === "partial";
  const pattern = document.getElementById("spelling-pattern");
  show("spelling-pattern", partial);
  if (partial) {
    const hidden = new Set(attempt.missing);
    let missingIndex = 0;
    pattern.innerHTML = [...word.word].map((character, index) => {
      if (!hidden.has(index)) return `<span class="spelling-letter">${escapeHtml(character)}</span>`;
      const slotIndex = missingIndex++;
      const value = attempt.result === "correct" ? character : [...attempt.input][slotIndex] || "";
      return `<input class="spelling-slot-input" type="text" inputmode="text" maxlength="1" autocomplete="off" autocapitalize="none" spellcheck="false" aria-label="第 ${slotIndex + 1} 个缺失字母" data-slot="${slotIndex}" value="${escapeHtml(value)}" ${attempt.locked ? "disabled" : ""}>`;
    }).join("");
    setText("spelling-entry-label", "按顺序填写缺失字母");
    document.querySelector(".spelling-entry").classList.add("is-hidden");
    const slots = [...pattern.querySelectorAll(".spelling-slot-input:not(:disabled)")];
    (slots.find(input => !input.value) || slots[0])?.focus({ preventScroll: true });
  } else {
    pattern.innerHTML = "";
    setText("spelling-entry-label", "英文拼写");
    document.querySelector(".spelling-entry").classList.remove("is-hidden");
  }
  const input = document.getElementById("spelling-input");
  input.value = attempt.input;
  input.disabled = attempt.locked;
  const fuzzy = document.getElementById("spelling-fuzzy");
  fuzzy.checked = attempt.fuzzy;
  fuzzy.disabled = attempt.locked;
  setText("spelling-answer", attempt.result === "revealed" ? word.word : "");
  show("spelling-answer", attempt.result === "revealed");
  const feedback = document.getElementById("spelling-feedback");
  feedback.classList.toggle("is-correct", attempt.result === "correct");
  feedback.classList.toggle("is-wrong", attempt.result === "wrong" || attempt.result === "revealed");
  setText("spelling-feedback", attempt.result === "correct" ? (attempt.fuzzy ? "拼写正确，已按模糊记录" : "拼写正确") : attempt.result === "wrong" ? "拼写错误，请重试" : attempt.result === "revealed" ? "已揭示答案，本次记录为不认识" : "");
  show("spelling-check", !attempt.locked);
  show("spelling-reveal", !attempt.locked);
  show("spelling-next", attempt.locked);
  scheduleCardFit();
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
  show("study-panel"); show("study-card"); show("empty-state", false); const card = document.getElementById("study-card"); card.classList.toggle("word-transition", state.animateCard); state.animateCard = false; const prompt = document.getElementById("word"); prompt.classList.toggle("meaning-prompt", direction === "zh-en" && !state.revealed); setText("word", direction === "zh-en" ? (meanings(word).join("；") || "暂无释义") : word.word); setText("word-phonetic", direction === "zh-en" && !state.revealed ? "" : phoneticFor(word)); setText("word-source", directionLabel()); setText("word-level", LIBRARIES[word.source].label); setText("word-index", String(state.position + 1).padStart(2, "0"));
  setText("answer-hint", ""); document.getElementById("answer-hint").classList.remove("is-correct", "is-wrong"); show("answer-hint", false);
  const definition = document.getElementById("definition"); definition.innerHTML = direction === "zh-en" ? `<span>${escapeHtml(word.word)}</span>` : meanings(word).map(m => `<span>${escapeHtml(m)}</span>`).join(" · "); definition.classList.toggle("direction-en-zh", direction === "en-zh"); definition.classList.toggle("direction-zh-en", direction === "zh-en"); definition.classList.toggle("is-revealed", state.revealed);
  const phrases = (word.phrases || []).slice(0, 5); const phraseBlock = phrases.map(p => `<div><strong>${escapeHtml(p.phrase)}</strong>${escapeHtml(p.translation)}</div>`).join(""); renderCardSection("phrases", "常用短语", phraseBlock);
  const sentences = (word.sentences || []).slice(0, 3); const examSentences = (word.examSentences || []).slice(0, 2); const sentenceBlock = [...sentences.map(item => `<div><strong>例句</strong>${escapeHtml(item.sentence)}${item.translation ? `<span>${escapeHtml(item.translation)}</span>` : ""}</div>`), ...examSentences.map(item => `<div><strong>真题</strong>${escapeHtml(item.sentence)}${item.source ? `<span>${escapeHtml(item.source)}</span>` : ""}</div>`)]; renderCardSection("sentences", "例句与真题", sentenceBlock.join(""));
  const etymologyText = String(word.etymology?.summary || "").trim(); const morphemes = Array.isArray(word.morphemes) ? word.morphemes.filter(item => item?.form && item?.meaning) : []; const etymologyBlock = [etymologyText ? `<div class="etymology-section"><strong>词源</strong><p>${escapeHtml(etymologyText)}</p></div>` : "", morphemes.length ? `<div class="etymology-section"><strong>词根词缀</strong><div class="morpheme-list">${morphemes.map(item => `<span><b>${escapeHtml(item.form)}</b><small>${escapeHtml(item.meaning)}</small></span>`).join("")}</div></div>` : ""].join(""); renderCardSection("etymology", "词源与词根词缀", etymologyBlock);
  show("definition", state.revealed); show("phrases", state.revealed && phrases.length); show("sentences", state.revealed && sentenceBlock.length); show("etymology", state.revealed && Boolean(etymologyBlock)); show("reveal-button", !state.revealed); show("rating-actions", state.revealed && state.mode !== "quiz"); show("quiz-options", state.mode === "quiz");
  if (state.mode === "quiz") renderQuiz(word); else document.getElementById("quiz-options").innerHTML = "";
  scheduleCardFit();
}
function phoneticFor(word) { const phonetic = word.phonetics && (word.phonetics.us || word.phonetics.uk) ? word.phonetics : state.phonetics[word.source]?.[word.word]; const values = value => (Array.isArray(value) ? value : String(value || "").split(/[;；]/)).map(item => item.trim()).filter(Boolean); const us = values(phonetic?.us); const uk = values(phonetic?.uk); if (!us.length && !uk.length) return "音标暂无"; return [us.length && `US ${us.map(value => `/${value}/`).join(" ")}`, uk.length && `UK ${uk.map(value => `/${value}/`).join(" ")}`].filter(Boolean).join(" · "); }
function checkSpelling(event) {
  event.preventDefault();
  const word = currentWord();
  if (!word) return;
  const attempt = spellingAttemptFor(word);
  if (attempt.locked) return;
  attempt.input = state.spellingKind === "partial"
    ? [...document.querySelectorAll(".spelling-slot-input")].map(input => input.value).join("")
    : document.getElementById("spelling-input").value;
  const entered = normalizedSpelling(attempt.input);
  if (!entered) {
    setText("spelling-feedback", "请先输入拼写");
    return;
  }
  const correct = isSpellingCorrect(word, entered, state.spellingKind, attempt.missing);
  if (correct) {
    attempt.locked = true;
    attempt.result = "correct";
    markProgress(word, attempt.fuzzy ? "mid" : "easy");
    schedulePostRatingRefresh();
  } else {
    attempt.result = "wrong";
  }
  renderSpellingCard();
  if (!correct) (state.spellingKind === "partial" ? document.querySelector(".spelling-slot-input:not(:disabled)") : document.getElementById("spelling-input"))?.focus();
}
function revealSpellingAnswer() {
  const word = currentWord();
  if (!word) return;
  const attempt = spellingAttemptFor(word);
  if (attempt.locked) return;
  attempt.input = state.spellingKind === "partial"
    ? [...document.querySelectorAll(".spelling-slot-input")].map(input => input.value).join("")
    : document.getElementById("spelling-input").value;
  attempt.locked = true;
  attempt.result = "revealed";
  markProgress(word, "hard");
  schedulePostRatingRefresh();
  renderSpellingCard();
}
function renderQuiz(answer) {
  const direction = currentDirection();
  setText("word", direction === "zh-en" ? (meanings(answer).join("；") || "暂无释义") : answer.word); setText("word-source", directionLabel()); const pool = allSelectedWords().filter(item => item.word !== answer.word); const options = shuffle([answer, ...shuffle(pool).slice(0, 3)]); document.getElementById("quiz-options").innerHTML = options.map((option, index) => `<button class="quiz-option" data-answer="${escapeHtml(option.word)}"><b>${String.fromCharCode(65 + index)}</b>&nbsp; ${escapeHtml(direction === "zh-en" ? option.word : (meanings(option).join("；") || ""))}</button>`).join("");
  document.querySelectorAll(".quiz-option").forEach(button => button.addEventListener("click", () => answerQuiz(button, answer)));
}
function answerQuiz(button, answer) { if (state.quizAnswered) return; state.quizAnswered = true; const correct = button.dataset.answer === answer.word; document.querySelectorAll(".quiz-option").forEach(item => { if (item.dataset.answer === answer.word) item.classList.add("correct"); }); if (!correct) { button.classList.add("wrong"); recordQuizMistake(answer); } markProgress(answer, correct ? "easy" : "hard"); const correctAnswer = currentDirection() === "zh-en" ? answer.word : meanings(answer).join("；"); const hint = document.getElementById("answer-hint"); hint.classList.remove("is-correct", "is-wrong"); hint.classList.add(correct ? "is-correct" : "is-wrong"); setText("answer-hint", correct ? "回答正确，即将进入下一题" : `正确答案：${correctAnswer}，即将进入下一题`); show("answer-hint"); schedulePostRatingRefresh(); state.quizAdvanceTimer = setTimeout(() => { state.quizAdvanceTimer = null; if (state.quizAnswered) next(); }, 900); }
function centerStudyPanel() { document.getElementById("study-panel")?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }); }
function centerSearchResults() { document.querySelector(".lookup-section")?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }); }
function centerStudyPanelAfterChange() { requestAnimationFrame(() => { centerStudyPanel(); scheduleCardFit(); window.setTimeout(scheduleCardFit, 360); }); }
function next() {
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

function localDateTimeValue(date) { const pad = value => String(value).padStart(2, "0"); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`; }
function setDefaultExportRange() { const now = new Date(); const start = new Date(now); start.setHours(0, 0, 0, 0); state.exportEndAuto = true; document.getElementById("export-start").value = localDateTimeValue(start); document.getElementById("export-end").value = localDateTimeValue(now); syncDateTimeDisplays(); }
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
function exportCsv() { syncExportEndToNow(); const rows = filteredExportRows(eventRows()).map(rowData); if (!rows.length) { setStatus("当前筛选范围没有记录", false); return; } const header = ["词汇", "掌握程度", "释义", "常用短语"]; const content = String.fromCharCode(0xfeff) + [header, ...rows.map(row => [row.word, row.rating, row.meanings, row.phrases])].map(row => row.map(csvCell).join(",")).join(String.fromCharCode(13, 10)); const blob = new Blob([content], { type: "text/csv;charset=utf-8" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `ELP-学习词汇-${todayKey()}.csv`; link.click(); URL.revokeObjectURL(url); setStatus(`已导出 ${rows.length} 个词`); }
function setExportPage(page) { const totalPages = Math.ceil(filteredExportRows(eventRows()).length / EXPORT_PAGE_SIZE); state.exportPage = totalPages ? Math.min(Math.max(1, Math.round(Number(page) || 1)), totalPages) : 1; renderExportPreview(); }

function syncPrivateLibraryReadiness() {
  const ready = state.builtInLibrariesReady;
  const message = ready ? "内置词库已就绪。自建词条保存在本设备，并包含在学习数据备份中。" : "内置词库还未全部加载；完成加载后才能新增或导入，以检查重名。";
  const status = document.getElementById("private-library-readiness");
  if (status) status.textContent = message;
  show("retry-private-library-index", !ready);
  const saveButton = document.getElementById("private-word-save");
  if (saveButton) saveButton.disabled = !ready;
  const commitButton = document.getElementById("private-import-commit");
  if (commitButton) commitButton.disabled = !ready || !state.pendingPrivateImport?.entries.length || state.pendingPrivateImport?.committed;
}
function privateWordValidation(value) {
  const word = normalizePrivateWord(value);
  if (!word) return { error: "请填写英文单词。" };
  if (!/^[\p{L}\p{N}][\p{L}\p{N}.'’+\-]*$/u.test(word.word)) return { error: "单词请使用字母、数字、连字符、撇号或句点，不要填短语。" };
  if (!word.translations.length) return { error: "请至少填写一条中文释义。" };
  return { word };
}
function privateBuiltinDuplicate(word) {
  return state.builtInWordSet.has(privateWordKey(word));
}
async function commitPrivateWordList(words, { renameFrom = "", replacement = null } = {}) {
  const normalized = normalizePrivateWordList(words);
  if (state.privateSaving) throw new Error("正在保存自建词，请稍候。");
  state.privateSaving = true; document.getElementById("private-library-dialog").inert = true;
  try {
    await withDataWriteLock(async () => {
      requireStarStore();
      if (localStorage.getItem(PRIVATE_WORDS_KEY) !== state.privateStorageRaw) throw new Error("自建词库已在其他页面更新，请重新打开页面后重试。");
      const current = await starStore.read();
      let graph = current.graph, details = { kind: "private-words" };
      if (renameFrom && replacement) {
        const preview = previewPrivateStarRename(graph, renameFrom, replacement);
        if (preview.conflicts.length) renamePrivateStarEntry(graph, renameFrom, replacement);
        if (starWordKey(renameFrom) !== starWordKey(replacement.word) && preview.affectedLinkIds.length
          && !confirm(`将“${renameFrom}”改为“${replacement.word}”，并迁移其 ${preview.affectedLinkIds.length} 条链接。旧词群如变为孤立群会保留。确定保存吗？`)) throw new Error("已取消修改，词条与原链接均保留。");
        graph = preview.nextGraph;
        details = { kind: "private-rename", fromEntryId: preview.fromEntryId, toEntryId: preview.toEntryId, affectedLinkIds: preview.affectedLinkIds, oldWord: renameFrom, newWord: replacement.word };
      }
      graph = refreshStarMapMembers(graph, { ...state.data, private: normalized }, state.libraryStatuses);
      const before = state.privateStorageRaw, after = JSON.stringify(normalized);
      let journalPrepared = false;
      try {
        const next = await starStore.commit(current.headRevisionId, () => graph, {
          details: { ...details, privateWordsAfter: structuredClone(normalized) },
          prepare(revisionId) {
            if (localStorage.getItem(PRIVATE_WORDS_KEY) !== before || localStorage.getItem(STAR_PRIVATE_JOURNAL_KEY)) throw new Error("自建词保存状态已改变，请重新打开页面。");
            localStorage.setItem(STAR_PRIVATE_JOURNAL_KEY, JSON.stringify({ version: 1, revisionId, before, after }));
            journalPrepared = true;
            localStorage.setItem(PRIVATE_WORDS_KEY, after);
          },
          rollback() { if (journalPrepared) recoverStarPrivateEdit(false); }
        });
        recoverStarPrivateEdit(true);
        state.starRecord = next; state.privateStorageRaw = after; starUi?.summary(next);
      } catch (error) {
        if (localStorage.getItem(STAR_PRIVATE_JOURNAL_KEY)) {
          restoreBlocked = true; document.body.inert = true;
          alert("自建词与星图保存的恢复尚未完成，请释放存储空间后重新打开页面；恢复完成前请勿继续操作。");
        }
        throw error;
      }
    });
    state.privateWords = normalized;
    state.data.private = normalized;
    rebuildSelectedWordIndex();
    updateLibraryCounts();
    if (state.selected.includes("private")) refreshQueue();
    updateStats();
    renderResults();
    renderQuizMistakes();
    renderExportPreview();
    renderPrivateWordList();
    syncWeightControls();
  } finally {
    state.privateSaving = false;
    document.getElementById("private-library-dialog").inert = false;
  }
}
function resetPrivateWordForm() {
  document.getElementById("private-word-form").reset();
  document.getElementById("private-word-original").value = "";
  setText("private-word-status", "");
  document.getElementById("private-word-save").textContent = "保存词条";
}
function editPrivateWord(word) {
  document.getElementById("private-word-original").value = word.word;
  document.getElementById("private-word").value = word.word;
  document.getElementById("private-meaning").value = word.translations.map(item => item.translation).join("\n");
  document.getElementById("private-type").value = word.translations[0]?.type || "";
  document.getElementById("private-phonetic-us").value = Array.isArray(word.phonetics?.us) ? word.phonetics.us.join("; ") : String(word.phonetics?.us || "");
  document.getElementById("private-phonetic-uk").value = Array.isArray(word.phonetics?.uk) ? word.phonetics.uk.join("; ") : String(word.phonetics?.uk || "");
  document.getElementById("private-phrases").value = word.phrases.map(item => `${item.phrase}${item.translation ? ` | ${item.translation}` : ""}`).join("\n");
  document.getElementById("private-sentences").value = word.sentences.map(item => `${item.sentence}${item.translation ? ` | ${item.translation}` : ""}`).join("\n");
  document.getElementById("private-word-save").textContent = "保存修改";
  setText("private-word-status", "");
  document.getElementById("private-word").focus();
}
function renderPrivateWordList() {
  const list = document.getElementById("private-word-list");
  if (!list) return;
  const query = privateWordKey(document.getElementById("private-word-search")?.value || "");
  const words = state.privateWords.filter(word => !query || privateWordKey([word.word, ...word.translations.map(item => item.translation)].join(" ")).includes(query));
  setText("private-library-count", state.privateWords.length.toLocaleString());
  setText("private-word-list-count", `${words.length} / ${state.privateWords.length} 个`);
  list.innerHTML = words.length ? words.map(word => `<div class="private-word-row"><div><strong>${escapeHtml(word.word)}</strong><span>${escapeHtml(word.translations.map(item => item.translation).join("；"))}</span></div><button class="button button-quiet" type="button" data-private-edit="${escapeHtml(word.word)}">编辑</button><button class="button button-quiet" type="button" data-private-delete="${escapeHtml(word.word)}">删除</button></div>`).join("") : `<p class="private-list-empty">${state.privateWords.length ? "没有匹配词条" : "还没有自建词条"}</p>`;
  list.querySelectorAll("[data-private-edit]").forEach(button => button.addEventListener("click", () => {
    const word = state.privateWords.find(item => privateWordKey(item.word) === privateWordKey(button.dataset.privateEdit));
    if (word) editPrivateWord(word);
  }));
  list.querySelectorAll("[data-private-delete]").forEach(button => button.addEventListener("click", async () => {
    const word = state.privateWords.find(item => privateWordKey(item.word) === privateWordKey(button.dataset.privateDelete));
    if (!word || !confirm(`从自建词库删除“${word.word}”？已有学习记录会保留；星图中的具体端点和链接会作为历史关系保留。`)) return;
    try {
      await commitPrivateWordList(state.privateWords.filter(item => privateWordKey(item.word) !== privateWordKey(word.word)));
      setText("private-word-status", `已删除“${word.word}”。`);
    } catch (error) { setText("private-word-status", error.message || "保存失败，请检查本机存储空间。"); }
  }));
}
async function savePrivateWord(event) {
  event.preventDefault();
  if (!state.builtInLibrariesReady) { setText("private-word-status", "请等待内置词库加载完成后再保存。"); return; }
  const original = document.getElementById("private-word-original").value;
  const now = Date.now();
  const existing = state.privateWords.find(item => privateWordKey(item.word) === privateWordKey(original));
  const raw = {
    word: document.getElementById("private-word").value,
    translations: splitPrivateValues(document.getElementById("private-meaning").value).map(translation => ({ translation, type: document.getElementById("private-type").value.trim() })),
    phonetics: { us: document.getElementById("private-phonetic-us").value.trim(), uk: document.getElementById("private-phonetic-uk").value.trim() },
    phrases: privatePairList(document.getElementById("private-phrases").value, "phrase", "translation"),
    sentences: privatePairList(document.getElementById("private-sentences").value, "sentence", "translation"),
    createdAt: existing?.createdAt || now,
    updatedAt: Math.max(now, (existing?.updatedAt || 0) + 1)
  };
  const validation = privateWordValidation(raw);
  if (validation.error) { setText("private-word-status", validation.error); return; }
  const word = validation.word;
  if (privateBuiltinDuplicate(word.word)) { setText("private-word-status", `“${word.word}”已存在于内置词库，未保存。`); return; }
  const key = privateWordKey(word.word);
  const duplicate = state.privateWords.find(item => privateWordKey(item.word) === key && privateWordKey(item.word) !== privateWordKey(original));
  if (duplicate) { setText("private-word-status", `自建词库已存在“${duplicate.word}”，请从词条列表编辑。`); return; }
  try {
    await commitPrivateWordList([...state.privateWords.filter(item => privateWordKey(item.word) !== privateWordKey(original)), word], { renameFrom: existing?.word || "", replacement: word });
    resetPrivateWordForm();
    setText("private-word-status", `已保存“${word.word}”。`);
    if (starUi?.waitingForPrivate()) { starUi.finishPrivate(word); document.getElementById("private-library-dialog").close(); }
  } catch (error) { setText("private-word-status", error.message || "保存失败，请检查本机存储空间。"); }
}
function renderPrivateImportPreview() {
  const preview = document.getElementById("private-import-preview");
  const pending = state.pendingPrivateImport;
  if (!pending) {
    preview.classList.remove("has-errors");
    preview.textContent = "选择 CSV、TSV 或 JSON 文件以预览。";
    syncPrivateLibraryReadiness();
    return;
  }
  const actionText = pending.committed ? `已完成：新增 ${pending.addCount} 个，更新 ${pending.updateCount} 个。` : pending.entries.length ? `可导入 ${pending.entries.length} 个（新增 ${pending.addCount}、更新 ${pending.updateCount}），${pending.errors.length} 行需修正或跳过。` : `没有可导入词条；${pending.errors.length} 行需修正或跳过。`;
  preview.classList.toggle("has-errors", pending.errors.length > 0);
  preview.innerHTML = `${escapeHtml(actionText)}${pending.errors.length ? `<ul class="private-import-errors">${pending.errors.slice(0, 12).map(error => `<li>${escapeHtml(error)}</li>`).join("")}</ul>${pending.errors.length > 12 ? `<div>另有 ${pending.errors.length - 12} 行错误</div>` : ""}` : ""}`;
  syncPrivateLibraryReadiness();
}
async function previewPrivateImport(file) {
  state.pendingPrivateImport = null;
  if (!file) { renderPrivateImportPreview(); return; }
  if (file.size > 10 * 1024 * 1024) {
    state.pendingPrivateImport = { entries: [], addCount: 0, updateCount: 0, errors: ["文件超过 10 MB。"] };
    renderPrivateImportPreview();
    return;
  }
  if (!state.builtInLibrariesReady) {
    state.pendingPrivateImport = { entries: [], addCount: 0, updateCount: 0, errors: ["请等内置词库全部加载完成后再预览。"] };
    renderPrivateImportPreview();
    return;
  }
  try {
    const text = await file.text();
    const extension = file.name.split(".").pop().toLocaleLowerCase("en-US");
    const rows = extension === "json" ? parsePrivateJson(text) : parsePrivateTabular(text, extension === "tsv" ? "\t" : ",");
    const entries = []; const errors = []; const seen = new Set(); let addCount = 0; let updateCount = 0;
    rows.forEach(({ rowNumber, value }) => {
      const validation = privateWordValidation(value);
      if (validation.error) { errors.push(`第 ${rowNumber} 行：${validation.error}`); return; }
      const word = validation.word; const key = privateWordKey(word.word);
      if (privateBuiltinDuplicate(word.word)) { errors.push(`第 ${rowNumber} 行：“${word.word}”已存在于内置词库。`); return; }
      if (seen.has(key)) { errors.push(`第 ${rowNumber} 行：文件中重复出现“${word.word}”。`); return; }
      seen.add(key);
      const current = state.privateWords.find(item => privateWordKey(item.word) === key);
      if (current) updateCount += 1; else addCount += 1;
      const now = Date.now();
      entries.push({ ...word, createdAt: current?.createdAt || now, updatedAt: Math.max(now, (current?.updatedAt || 0) + 1) });
    });
    state.pendingPrivateImport = { entries, errors, addCount, updateCount, committed: false };
  } catch (error) {
    state.pendingPrivateImport = { entries: [], errors: [error.message || "无法解析此文件。"], addCount: 0, updateCount: 0 };
  }
  renderPrivateImportPreview();
}
async function commitPrivateImport() {
  const pending = state.pendingPrivateImport;
  if (!pending?.entries.length || pending.committed || !state.builtInLibrariesReady) return;
  try {
    await commitPrivateWordList([...state.privateWords, ...pending.entries]);
    state.pendingPrivateImport = { ...pending, entries: [], committed: true };
    renderPrivateImportPreview();
    setText("private-word-status", `批量导入完成：新增 ${pending.addCount} 个，更新 ${pending.updateCount} 个。`);
  } catch (error) {
    setText("private-import-preview", error.message || "导入失败，请检查本机存储空间。");
    document.getElementById("private-import-preview").classList.add("has-errors");
  }
}
function privateTemplateDownload(format) {
  let content; let mime; let fileName;
  if (format === "csv") {
    const rows = [
      ["单词", "中文释义", "词性", "美式音标", "英式音标", "短语", "例句"],
    ];
    content = String.fromCharCode(0xfeff) + rows.map(row => row.map(csvCell).join(",")).join("\r\n");
    mime = "text/csv;charset=utf-8"; fileName = "ELP-自建词库模板.csv";
  } else {
    content = JSON.stringify({ format: "elp-private-word-list", version: 1, words: [] }, null, 2);
    mime = "application/json;charset=utf-8"; fileName = "ELP-自建词库模板.json";
  }
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a"); link.href = url; link.download = fileName; link.click(); URL.revokeObjectURL(url);
}
function openPrivateLibrary() {
  resetPrivateWordForm();
  renderPrivateWordList();
  renderPrivateImportPreview();
  syncPrivateLibraryReadiness();
  document.getElementById("private-library-dialog").showModal();
  if (!state.builtInLibrariesReady) retryPrivateLibraryIndex();
}
async function retryPrivateLibraryIndex() {
  const button = document.getElementById("retry-private-library-index");
  if (button) button.disabled = true;
  const ids = Object.keys(LIBRARIES).filter(id => id !== "private" && !Array.isArray(state.data[id]));
  await Promise.all(ids.map(loadLibrary));
  const allBaseLibrariesLoaded = Object.keys(LIBRARIES).filter(id => id !== "private").every(id => Array.isArray(state.data[id]));
  if (allBaseLibrariesLoaded && (ids.length || !state.builtInSupplementIndexReady)) {
    if (state.supplementLoadPromise) await state.supplementLoadPromise;
    await loadSupplementData();
  } else if (!state.builtInSupplementIndexReady && state.supplementLoadPromise) await state.supplementLoadPromise;
  rebuildLoadedWordIndex();
  updateLibraryCounts();
  if (button) button.disabled = false;
  syncPrivateLibraryReadiness();
  if (!state.builtInLibrariesReady) setText("private-library-readiness", "内置词库仍未全部加载，请检查网络后重试。");
}
function selectPrivateEditorTab(tab) {
  state.privateEditorTab = tab === "batch" ? "batch" : "single";
  document.querySelectorAll("[data-private-tab]").forEach(button => {
    const active = button.dataset.privateTab === state.privateEditorTab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  show("private-single-view", state.privateEditorTab === "single");
  show("private-batch-view", state.privateEditorTab === "batch");
}

document.querySelectorAll("[data-library]").forEach(input => input.addEventListener("change", () => { clearLookupContext(); state.selected = [...document.querySelectorAll("[data-library]:checked")].map(item => item.dataset.library); rebuildSelectedWordIndex(); syncWeightControls(); refreshQueue(); updateStats(); renderResults(); renderQuizMistakes(); }));
document.querySelectorAll("[data-weight-library]").forEach(input => input.addEventListener("input", event => { cancelWeightAnimation(); state.weights[event.target.dataset.weightLibrary] = Number(event.target.value); state.weightPreset = "custom"; syncWeightControls(); }));
document.querySelectorAll("[data-weight-library]").forEach(input => input.addEventListener("change", () => { clearLookupContext(); refreshQueue(); }));
document.querySelectorAll("[data-preset]").forEach(button => button.addEventListener("click", () => applyWeightPreset(button.dataset.preset)));
document.getElementById("save-custom-weight").addEventListener("click", saveCurrentCustomWeights);
document.querySelectorAll("[data-mode]").forEach(button => button.addEventListener("click", () => { const nextMode = button.dataset.mode; clearLookupContext(); if (state.mode === LOOP_REVIEW_MODE && nextMode !== LOOP_REVIEW_MODE) saveLoopReviewSession(); document.querySelectorAll("[data-mode]").forEach(item => item.classList.remove("active")); button.classList.add("active"); state.mode = nextMode; setText("mode-title", modeTitle(state.mode)); syncLoopReviewControls(); if (state.mode === LOOP_REVIEW_MODE) { if (!restoreLoopReviewSession()) applyLoopReviewRange(); } else refreshQueue(); }));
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
function toggleSpellingScope() {
  state.spellingScope = state.spellingScope === "learned" ? "library" : "learned";
  syncSpellingControls();
  refreshQueue();
}
document.querySelectorAll("[data-spelling-scope]").forEach(button => button.addEventListener("click", toggleSpellingScope));
function changeSpellingKind(kind) {
  const nextKind = kind === "partial" ? "partial" : "full";
  if (nextKind === state.spellingKind) return;
  const word = currentWord();
  const attempt = word ? spellingAttemptFor(word) : null;
  state.spellingKind = nextKind;
  if (attempt && !attempt.locked) {
    attempt.input = "";
    attempt.result = "";
    attempt.missing = nextKind === "partial" ? missingSpellingPositions(word) : [];
  }
  syncSpellingControls();
  renderCard();
  if (word) document.getElementById(attempt?.locked ? "spelling-next" : "spelling-input").focus();
}
document.querySelectorAll("[data-spelling-kind]").forEach(button => button.addEventListener("click", () => changeSpellingKind(button.dataset.spellingKind)));
document.getElementById("spelling-card-content").addEventListener("submit", checkSpelling);
document.getElementById("spelling-reveal").addEventListener("click", revealSpellingAnswer);
document.getElementById("spelling-next").addEventListener("click", next);
document.getElementById("spelling-input").addEventListener("input", event => {
  const word = currentWord();
  if (!word) return;
  const attempt = spellingAttemptFor(word);
  attempt.input = event.target.value;
  if (attempt.result === "wrong") {
    attempt.result = "";
    const feedback = document.getElementById("spelling-feedback");
    feedback.classList.remove("is-wrong");
    setText("spelling-feedback", "");
  }
});
document.getElementById("spelling-pattern").addEventListener("input", event => {
  const input = event.target.closest(".spelling-slot-input");
  if (!input) return;
  const slots = [...document.querySelectorAll(".spelling-slot-input")];
  input.value = [...input.value].filter(character => /[a-z]/i.test(character)).slice(-1)[0] || "";
  const attempt = spellingAttemptFor(currentWord());
  attempt.input = slots.map(slot => slot.value).join("");
  if (attempt.result === "wrong") {
    attempt.result = "";
    setText("spelling-feedback", "");
    document.getElementById("spelling-feedback").classList.remove("is-wrong");
  }
  const nextSlot = slots.slice(slots.indexOf(input) + 1).find(slot => !slot.value) || slots.find(slot => !slot.value);
  if (input.value) nextSlot?.focus({ preventScroll: true });
});
document.getElementById("spelling-pattern").addEventListener("keydown", event => {
  const input = event.target.closest(".spelling-slot-input");
  if (!input) return;
  const slots = [...document.querySelectorAll(".spelling-slot-input")];
  const index = slots.indexOf(input);
  if (event.key === "Backspace" && !input.value && index > 0) {
    event.preventDefault();
    slots[index - 1].value = "";
    slots[index - 1].dispatchEvent(new Event("input", { bubbles: true }));
    slots[index - 1].focus({ preventScroll: true });
  } else if (event.key === "ArrowLeft" && index > 0) {
    event.preventDefault();
    slots[index - 1].focus({ preventScroll: true });
  } else if (event.key === "ArrowRight" && index < slots.length - 1) {
    event.preventDefault();
    slots[index + 1].focus({ preventScroll: true });
  }
});
document.getElementById("spelling-fuzzy").addEventListener("change", event => {
  const word = currentWord();
  if (word) spellingAttemptFor(word).fuzzy = event.target.checked;
});
function commitDailyTarget(event) { clearLookupContext(); applyDailyTarget(event.target.value); refreshQueue(); updateStats(); }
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
document.getElementById("merge-learning-data").addEventListener("click", () => document.getElementById("merge-learning-data-file").click());
document.getElementById("merge-learning-data-file").addEventListener("change", event => { const file = event.target.files?.[0]; openMergePreview(file); event.target.value = ""; });
document.getElementById("merge-confirm").addEventListener("click", confirmMerge);
document.getElementById("merge-cancel").addEventListener("click", () => { state.pendingMerge = null; document.getElementById("merge-dialog").close(); });
document.getElementById("merge-close").addEventListener("click", () => { state.pendingMerge = null; document.getElementById("merge-dialog").close(); });
document.getElementById("reveal-button").addEventListener("click", reveal); document.getElementById("retry-load").addEventListener("click", retryFailedLibraries); document.getElementById("return-to-learning").addEventListener("click", returnToLearningQueue); document.querySelectorAll("[data-rating]").forEach(button => button.addEventListener("click", () => { markProgress(currentWord(), button.dataset.rating); next(); schedulePostRatingRefresh(); }));
document.getElementById("continue-learning").addEventListener("click", continueLearning);
document.getElementById("continue-spelling").addEventListener("click", () => { if (state.mode !== "spelling") return; refreshQueue(); centerStudyPanelAfterChange(); });
document.getElementById("manage-private-library").addEventListener("click", openPrivateLibrary);
document.getElementById("private-library-dialog").addEventListener("cancel", event => { if (state.privateSaving) event.preventDefault(); });
document.getElementById("private-library-close").addEventListener("click", () => document.getElementById("private-library-dialog").close());
document.getElementById("retry-private-library-index").addEventListener("click", retryPrivateLibraryIndex);
document.querySelectorAll("[data-private-tab]").forEach(button => button.addEventListener("click", () => selectPrivateEditorTab(button.dataset.privateTab)));
document.getElementById("private-word-form").addEventListener("submit", savePrivateWord);
document.getElementById("private-word-reset").addEventListener("click", resetPrivateWordForm);
document.getElementById("private-word-search").addEventListener("input", renderPrivateWordList);
document.getElementById("private-import-file").addEventListener("change", event => { const file = event.target.files?.[0]; previewPrivateImport(file); event.target.value = ""; });
document.getElementById("private-import-commit").addEventListener("click", commitPrivateImport);
document.getElementById("private-download-csv-template").addEventListener("click", () => privateTemplateDownload("csv"));
document.getElementById("private-download-json-template").addEventListener("click", () => privateTemplateDownload("json"));
document.getElementById("word-search-form").addEventListener("submit", event => { event.preventDefault(); centerSearchResults(); }); document.getElementById("search-exact").addEventListener("change", event => { state.searchExact = event.target.checked; state.searchPage = 1; renderResults(); }); document.querySelectorAll("[data-search-logic]").forEach(button => button.addEventListener("click", () => { state.searchLogic = button.dataset.searchLogic === "any" ? "any" : "all"; state.searchPage = 1; syncSearchLogicControls(); renderResults(); }));
document.getElementById("export-refresh").addEventListener("click", () => { syncExportEndToNow(); state.exportPage = 1; renderExportPreview(); }); document.getElementById("export-csv").addEventListener("click", exportCsv); document.getElementById("export-start").addEventListener("change", () => { state.exportPage = 1; renderExportPreview(); }); document.getElementById("export-end").addEventListener("change", () => { state.exportPage = 1; renderExportPreview(); }); document.getElementById("export-search").addEventListener("input", event => { state.exportQuery = event.target.value; state.exportPage = 1; renderExportPreview(); }); document.querySelectorAll("[data-export-rating]").forEach(input => input.addEventListener("change", () => { state.exportRatings = [...document.querySelectorAll("[data-export-rating]:checked")].map(item => item.value); state.exportPage = 1; renderExportPreview(); })); document.getElementById("export-prev").addEventListener("click", () => setExportPage(state.exportPage - 1)); document.getElementById("export-next").addEventListener("click", () => setExportPage(state.exportPage + 1)); document.getElementById("export-page-go").addEventListener("click", () => setExportPage(document.getElementById("export-page-input").value)); document.getElementById("export-page-input").addEventListener("keydown", event => { if (event.key === "Enter") setExportPage(event.target.value); });
function clearLearningData() { if (!confirm("确定清空本机学习记录吗？此操作不可撤销，建议先导出学习数据。")) return; clearLookupContext(); state.progress = {}; state.events = []; state.quizMistakes = {}; state.parentBackupIds = []; saveProgress(); saveEvents(); saveQuizMistakes(); saveParentBackupIds(); refreshQueue(); updateStats(); renderQuizMistakes(); renderExportPreview(); setDataBackupStatus("学习记录已清空"); }
document.getElementById("clear-learning-data").addEventListener("click", clearLearningData);
document.addEventListener("keydown", event => {
  if (restoreBlocked) { event.preventDefault(); return; }
  if (document.querySelector("dialog[open]")) return;
  if (state.mode === "spelling") {
    const target = event.target;
    const inSpellingCard = target instanceof Element && target.closest("#spelling-card-content");
    const bodyFocused = target === document.body || target === document.documentElement;
    const studyCardFocused = target instanceof Element && target.closest("#study-card");
    const spellingInputFocused = target instanceof Element && target.id === "spelling-input";
    const spellingActionFocused = target instanceof Element && target.closest(".spelling-actions");
    if (event.key === "Alt" && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      revealSpellingAnswer();
      return;
    }
    const isOne = event.key === "1" || event.code === "Digit1" || event.code === "Numpad1";
    if (isOne && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (inSpellingCard || bodyFocused)) {
      event.preventDefault();
      const word = currentWord();
      const attempt = word ? spellingAttemptFor(word) : null;
      if (attempt && !attempt.locked) {
        attempt.fuzzy = !attempt.fuzzy;
        document.getElementById("spelling-fuzzy").checked = attempt.fuzzy;
      }
      return;
    }
    const shortcutKey = event.key.toLowerCase();
    if (event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && (shortcutKey === "s" || shortcutKey === "e")) {
      event.preventDefault();
      if (event.repeat) return;
      if (shortcutKey === "s") changeSpellingKind(state.spellingKind === "full" ? "partial" : "full");
      else toggleSpellingScope();
      return;
    }
    if (event.key === "Enter" && !event.repeat && !event.isComposing && (spellingInputFocused || spellingActionFocused || studyCardFocused || bodyFocused)) {
      event.preventDefault();
      const word = currentWord();
      const attempt = word ? spellingAttemptFor(word) : null;
      if (attempt?.locked) next();
      else checkSpelling(event);
    }
    return;
  }
  if (event.target.matches("input")) return;
  if (event.code === "Space") { event.preventDefault(); if (!state.revealed) reveal(); }
  if (event.key === "Enter" && state.revealed) next();
  if (state.revealed && state.mode !== "quiz" && ["1", "2", "3"].includes(event.key)) { markProgress(currentWord(), ({ "1": "hard", "2": "mid", "3": "easy" })[event.key]); next(); schedulePostRatingRefresh(); }
});
window.addEventListener("resize", scheduleCardFit);
function syncSearchPagination(totalPages) { const visible = totalPages > 1; show("search-pagination", visible); setText("search-page-info", totalPages ? `第 ${state.searchPage} / ${totalPages} 页` : ""); const previous = document.getElementById("search-prev"); const nextButton = document.getElementById("search-next"); if (previous) previous.disabled = !visible || state.searchPage <= 1; if (nextButton) nextButton.disabled = !visible || state.searchPage >= totalPages; }
function setSearchPage(page) { window.clearTimeout(searchRenderTimer); state.searchPage = Math.max(1, Math.round(Number(page) || 1)); renderResults(); }
function renderResults() {
  const list = document.getElementById("result-list");
  const query = normalizeSearchText(state.search);
  if (!query) {
    list.classList.remove("has-search-slots");
    list.innerHTML = "<div class='result-row'><span class='result-meaning'>输入英文单词、中文释义或短语开始查找</span></div>";
    setText("result-count", "");
    syncSearchPagination(0);
    return;
  }
  const pageStart = (state.searchPage - 1) * SEARCH_PAGE_SIZE;
  let { entries: hits, total } = matchedSearchEntries(state.searchIndex, query, pageStart + SEARCH_PAGE_SIZE, state.searchExact, state.searchLogic);
  const totalPages = Math.ceil(total / SEARCH_PAGE_SIZE);
  state.searchPage = totalPages ? Math.min(state.searchPage, totalPages) : 1;
  if (pageStart >= total && state.searchPage !== 1) return renderResults();
  const pageHits = hits.slice(pageStart, pageStart + SEARCH_PAGE_SIZE).map(entry => ({
    ...entry,
    sources: matchingSearchSources(entry.fields, query, state.searchExact)
  }));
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


await initialiseStarLinking();
loadData();
