import { validateStarBackup } from "./star-map-store.mjs";
import { LIBRARIES, WEIGHT_PRESETS, matchingWeightPreset } from "./vocabulary.mjs";
import { LOOP_REVIEW_MODE, normalizeEventList, normalizeProgressMap, progressRecordParts } from "./learning-records.mjs";
import { normalizePrivateWordList } from "./private-words.mjs";
import { normalizeSpeechAccent } from "./speech.mjs";

const BACKUP_FORMAT = "elp-learning-data";
const BACKUP_VERSION = 3;
function backupHistory(state) {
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
  Object.entries(state.progress).forEach(([storageKey, progress]) => {
    const parts = progressRecordParts(storageKey, progress); const source = parts.source || sourceFor(parts.word); const word = parts.word; const key = `${source}:${word}`;
    if (!history.has(key)) history.set(key, { word, source, firstLearnedAt: null, lastLearnedAt: null, attempts: Number(progress.seen) || 0, ratings: { hard: Number(progress.wrong) || 0, mid: 0, easy: Number(progress.correct) || 0, skip: Number(progress.skipped) || 0 } });
  });
  return [...history.values()].sort((a, b) => (b.lastLearnedAt || 0) - (a.lastLearnedAt || 0));
}
function buildBackupPayload(state, makeId, starMap) {
  const verifiedStarMap = validateStarBackup(starMap);
  const backupId = makeId("backup");
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, metadata: { schemaVersion: BACKUP_VERSION, progressKeyFormat: "source:word", backupId, deviceId: state.deviceId, parentBackupIds: [...state.parentBackupIds], exportedAt: new Date().toISOString(), timezoneOffsetMinutes: -new Date().getTimezoneOffset() }, settings: { selected: [...state.selected], mode: state.mode, direction: state.direction, directionRatio: state.directionRatio, speechAccent: normalizeSpeechAccent(state.speechAccent), autoPronounce: Boolean(state.autoPronounce), theme: state.theme, dailyTarget: state.dailyTarget, weights: { ...state.weights }, customWeights: state.customWeights ? { ...state.customWeights } : null, weightPreset: state.weightPreset }, records: { progress: state.progress, events: state.events, quizMistakes: state.quizMistakes, privateWords: state.privateWords, starMap: verifiedStarMap }, history: backupHistory(state) };
}
function finiteNumber(value, fallback = 0) { const number = Number(value); return Number.isFinite(number) ? number : fallback; }
function normalizeBackupWeights(value, fallback = WEIGHT_PRESETS.equal) { const source = value && typeof value === "object" && !Array.isArray(value) ? value : fallback; return Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, Math.min(100, Math.max(0, finiteNumber(source[id], fallback[id] ?? 25)))])); }
function normalizeBackupData(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.format !== BACKUP_FORMAT || ![1, 2, BACKUP_VERSION].includes(Number(payload.version))) throw new Error("文件不是兼容的 ELP 学习数据备份");
  const isMap = value => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!isMap(payload.records) || !isMap(payload.records.progress) || !Array.isArray(payload.records.events)) throw new Error("备份记录缺少必需字段或已损坏，未导入。");
  if ((payload.records.privateWords != null && !Array.isArray(payload.records.privateWords)) || (payload.records.quizMistakes != null && !isMap(payload.records.quizMistakes))) throw new Error("备份词条或错题字段已损坏，未导入。");
  if (Number(payload.version) < 3 && Object.hasOwn(payload.records, "starMap")) throw new Error("旧格式包含未支持的星图字段，未导入。");
  const starMap = Number(payload.version) === 3 ? validateStarBackup(payload.records.starMap) : null;
  if (starMap && !Array.isArray(payload.records.privateWords)) throw new Error("统一备份缺少自建词字段，未导入。");
  const metadata = payload.metadata && typeof payload.metadata === "object" ? payload.metadata : {};
  const settings = payload.settings && typeof payload.settings === "object" ? payload.settings : {};
  const records = payload.records && typeof payload.records === "object" ? payload.records : {};
  const progress = normalizeProgressMap(records.progress);
  const events = Array.isArray(records.events) ? normalizeEventList(records.events) : [];
  if (starMap && (events.length !== records.events.length || Object.keys(progress).length !== Object.keys(records.progress).length)) throw new Error("统一备份的学习记录已损坏，未导入。");
  const privateWords = Array.isArray(records.privateWords) ? normalizePrivateWordList(records.privateWords) : null;
  if (starMap && (privateWords.length !== records.privateWords.length || records.privateWords.some(word => !word || typeof word.word !== "string" || !Array.isArray(word.translations) || word.translations.some(item => !item || typeof item.translation !== "string" || !item.translation.trim() || item.type !== undefined && typeof item.type !== "string")))) throw new Error("统一备份的自建词条损坏或重复，未导入。");
  const quizMistakes = {};
  if (records.quizMistakes && typeof records.quizMistakes === "object" && !Array.isArray(records.quizMistakes)) Object.values(records.quizMistakes).forEach(item => { if (!item || typeof item !== "object" || !String(item.word || "").trim() || !Object.prototype.hasOwnProperty.call(LIBRARIES, item.source)) return; const word = String(item.word).trim(); quizMistakes[`${item.source}:${word}`] = { word, source: item.source, count: Math.max(1, Math.round(finiteNumber(item.count, 1))), firstWrongAt: Math.max(0, Math.round(finiteNumber(item.firstWrongAt))), lastWrongAt: Math.max(0, Math.round(finiteNumber(item.lastWrongAt))) }; });
  if (starMap && records.quizMistakes && Object.keys(quizMistakes).length !== Object.keys(records.quizMistakes).length) throw new Error("统一备份的错题记录已损坏，未导入。");
  const selected = Array.isArray(settings.selected) ? settings.selected.filter(id => Object.prototype.hasOwnProperty.call(LIBRARIES, id)) : Object.keys(LIBRARIES).filter(id => id !== "private");
  const weights = normalizeBackupWeights(settings.weights);
  const customWeights = settings.customWeights === null || settings.customWeights === undefined ? null : normalizeBackupWeights(settings.customWeights);
  const mode = ["learn", "quiz", "review", LOOP_REVIEW_MODE, "spelling"].includes(settings.mode) ? settings.mode : "learn";
  const direction = ["zh-en", "en-zh", "random"].includes(settings.direction) ? settings.direction : "en-zh";
  const directionRatio = Math.min(100, Math.max(0, Math.round(finiteNumber(settings.directionRatio, 75))));
  const speechAccent = normalizeSpeechAccent(settings.speechAccent);
  const autoPronounce = Boolean(settings.autoPronounce);
  const theme = settings.theme === "night" ? "night" : "day";
  const dailyTarget = Math.min(200, Math.max(20, Math.round(finiteNumber(settings.dailyTarget, 20))));
  const weightPreset = ["equal", "cet6", "postgrad", "toefl", "sat", "entry", "custom"].includes(settings.weightPreset) ? settings.weightPreset : (matchingWeightPreset(weights) || "custom");
  const parentBackupIds = Array.isArray(metadata.parentBackupIds) ? metadata.parentBackupIds.filter(item => typeof item === "string" && item.trim()).slice(-8) : [];
  if (typeof metadata.backupId === "string" && metadata.backupId.trim()) parentBackupIds.push(metadata.backupId);
  return { starMap, version: Number(payload.version), backupId: typeof metadata.backupId === "string" ? metadata.backupId : "", progress, events, quizMistakes, privateWords, selected, mode, direction, directionRatio, speechAccent, autoPronounce, theme, dailyTarget, weights, customWeights, weightPreset, parentBackupIds: [...new Set(parentBackupIds)].slice(-8) };
}

export { BACKUP_FORMAT, BACKUP_VERSION, buildBackupPayload, normalizeBackupData };
