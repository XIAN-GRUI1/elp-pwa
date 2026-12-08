import { createBackupMergeUI } from "./backup-merge-ui.mjs";
import { writeUnifiedRestore } from "./unified-restore.mjs";
import { buildBackupPayload as createBackupPayload, normalizeBackupData } from "./backup-format.mjs";
import { buildMergePlan as createMergePlan } from "./backup-merge.mjs";
import { LOOP_REVIEW_MODE } from "./learning-records.mjs";

function createBackupUI(deps) {
  const {
    state,
    keys,
    backupStorageKeys,
    makeId,
    todayKey,
    setText,
    modeTitle,
    withDataWriteLock,
    requireStarStore,
    getStarStore,
    getStarUi,
    getLearningStore,
    isStorageOverflowed,
    clearStorageOverflow,
    isBackupBusy,
    beginBackupOperation,
    endBackupOperation,
    writeRestorableEntries,
    blockRestore,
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
    broadcastSnapshotChanged
  } = deps;

  function setDataBackupStatus(text, good = true) {
    const element = document.getElementById("data-backup-status");
    if (element) { element.textContent = text; element.style.color = good ? "var(--muted)" : "var(--red)"; }
  }

  function backupStorageSnapshot() {
    return backupStorageKeys.map(key => [key, localStorage.getItem(key)]);
  }

  function assertBackupSnapshot(snapshot) {
    if (snapshot && snapshot.some(([key, value]) => localStorage.getItem(key) !== value)) {
      throw new Error("本机数据已在预览期间变化，请重新选择文件生成预览。");
    }
  }

  async function buildBackupPayload(checkpoint = true) {
    return withDataWriteLock(async () => {
      requireStarStore();
      if (localStorage.getItem(keys.RESTORE_JOURNAL_KEY) || localStorage.getItem(keys.STAR_PRIVATE_JOURNAL_KEY)) throw new Error("上次数据恢复尚未完成，请重新打开页面。");
      if (localStorage.getItem(keys.PRIVATE_WORDS_KEY) !== state.privateStorageRaw) throw new Error("自建词库已在其他页面变化，请重新打开页面后备份。");
      if (!isStorageOverflowed() && (JSON.stringify(loadProgress()) !== JSON.stringify(state.progress) || JSON.stringify(loadEvents()) !== JSON.stringify(state.events))) throw new Error("学习记录已在其他页面变化，请重新打开页面后备份或合并。");
      const starStore = getStarStore();
      const starUi = getStarUi();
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
      const starStore = getStarStore();
      const starUi = getStarUi();
      state.starRecord = await writeUnifiedRestore(starStore, expectedHead, starMap, entries, { kind: "unified-restore", privateWordsAfter: structuredClone(privateWords) });
      starUi?.summary(state.starRecord);
    } catch (error) {
      if (error.recoveryRequired) blockRestore("统一恢复尚未完成，请勿继续操作；释放存储空间后重新打开页面恢复。");
      throw error;
    }
  }

  function buildMergePlan(payload) {
    return createMergePlan(state, payload);
  }

  async function applyMergedRecords(plan) {
    const parentBackupIds = [...new Set([...state.parentBackupIds, ...plan.parentBackupIds, ...(plan.backupId ? [plan.backupId] : [])])].slice(-8);
    await withDataWriteLock(async () => {
      assertBackupSnapshot(plan.localSnapshot);
      const starStore = getStarStore();
      if ((await starStore.read()).headRevisionId !== plan.expectedHead) throw new Error("星图已在预览期间变化，请重新生成预览。");
      await writeBackupEntries([[keys.STORAGE_KEY, JSON.stringify(plan.progress)], [keys.EVENTS_KEY, JSON.stringify(plan.events)], [keys.QUIZ_MISTAKES_KEY, JSON.stringify(plan.quizMistakes)], [keys.LINEAGE_KEY, JSON.stringify(parentBackupIds)], [keys.PRIVATE_WORDS_KEY, JSON.stringify(plan.privateWords)]], plan.starMap, plan.expectedHead, plan.privateWords);
    });
    state.privateStorageRaw = localStorage.getItem(keys.PRIVATE_WORDS_KEY);
    clearLookupContext(); state.progress = plan.progress; state.events = plan.events; state.quizMistakes = plan.quizMistakes; state.privateWords = plan.privateWords; state.data.private = state.privateWords; state.parentBackupIds = parentBackupIds;
    clearStorageOverflow();
    await getLearningStore()?.replaceLearningSnapshot(state.progress, state.events).catch(() => {});
    broadcastSnapshotChanged();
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

  async function confirmMerge() {
    const plan = state.pendingMerge; if (!plan || mergeBusy) return;
    const quizPaused = beginBackupOperation();
    mergeBusy = true; document.getElementById("merge-dialog").inert = true;
    try {
      const resolution = mergeGraphUI.finish();
      assertBackupSnapshot(plan.localSnapshot);
      const starStore = getStarStore();
      if ((await starStore.read()).headRevisionId !== plan.expectedHead) throw new Error("星图已在预览期间变化，请重新生成预览。");
      const safetyBackup = await buildBackupPayload(false); downloadBackup(safetyBackup);
      const completedPlan = { ...plan, ...resolution, parentBackupIds: [...new Set([...state.parentBackupIds, ...plan.parentBackupIds, safetyBackup.metadata.backupId, ...(plan.backupId ? [plan.backupId] : [])])] };
      await applyMergedRecords(completedPlan); setDataBackupStatus(`合并完成：${completedPlan.events.length.toLocaleString()} 条记录、${completedPlan.privateWords.length.toLocaleString()} 个自建词条；星图已按预览处理`);
      state.pendingMerge = null; document.getElementById("merge-dialog").close();
    } catch (error) { setDataBackupStatus(error.message || "合并失败，当前记录未改变", false); }
    finally { mergeBusy = false; document.getElementById("merge-dialog").inert = false; endBackupOperation(quizPaused); }
  }

  async function exportLearningData() {
    if (isBackupBusy()) { setDataBackupStatus("正在恢复，请稍候再导出。", false); return; }
    try { const payload = await buildBackupPayload(); downloadBackup(payload); state.parentBackupIds = [payload.metadata.backupId]; saveParentBackupIds(); setDataBackupStatus("已导出统一 v3 备份：学习记录、自建词、偏好和星图完整历史。"); }
    catch (error) { setDataBackupStatus(error.message || "备份失败，未生成不完整文件。", false); }
  }

  function downloadBackup(payloadObject) {
    const payload = JSON.stringify(payloadObject, null, 2);
    const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ELP-学习数据-${todayKey()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return payloadObject.metadata.backupId;
  }

  async function importLearningData(file) {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { setDataBackupStatus("备份文件超过 25 MB，未导入", false); return; }
    if (isBackupBusy()) { setDataBackupStatus("正在写入备份，请稍候。", false); return; }
    let operationStarted = false, quizPaused = false;
    try {
      const payload = normalizeBackupData(JSON.parse(await file.text()));
      const starStore = getStarStore();
      const previewHead = (await starStore.read()).headRevisionId, snapshot = backupStorageSnapshot();
      const graphSummary = payload.starMap ? `星图会被完整覆盖为文件中的 ${payload.starMap.record.graph.groups.length} 个词群、${payload.starMap.record.graph.links.length} 条链接（空图也会覆盖）。` : "旧备份没有星图，本机星图保留。";
      if (!confirm(`导入会覆盖当前学习记录、自建词及偏好。${graphSummary} 确认前请保留备份；将先下载当前统一安全备份。确定继续吗？`)) return;
      quizPaused = beginBackupOperation(); operationStarted = true;
      downloadBackup(await buildBackupPayload(false));
      const entries = [[keys.STORAGE_KEY, JSON.stringify(payload.progress)], [keys.EVENTS_KEY, JSON.stringify(payload.events)], [keys.QUIZ_MISTAKES_KEY, JSON.stringify(payload.quizMistakes)], [keys.LINEAGE_KEY, JSON.stringify(payload.parentBackupIds)], [keys.TARGET_KEY, String(payload.dailyTarget)], [keys.DIRECTION_KEY, payload.direction], [keys.DIRECTION_RATIO_KEY, String(payload.directionRatio)], [keys.SPEECH_ACCENT_KEY, payload.speechAccent], [keys.AUTO_PRONOUNCE_KEY, payload.autoPronounce ? "1" : "0"], [keys.THEME_KEY, payload.theme], [keys.WEIGHTS_KEY, JSON.stringify(payload.weights)], [keys.CUSTOM_WEIGHTS_KEY, JSON.stringify(payload.customWeights)]];
      if (payload.privateWords) entries.unshift([keys.PRIVATE_WORDS_KEY, JSON.stringify(payload.privateWords)]);
      await withDataWriteLock(async () => {
        assertBackupSnapshot(snapshot);
        if ((await starStore.read()).headRevisionId !== previewHead) throw new Error("星图已在确认期间变化，未导入。请重新选择文件。");
        await writeBackupEntries(entries, payload.starMap, previewHead, payload.privateWords || state.privateWords);
      });
      state.privateStorageRaw = localStorage.getItem(keys.PRIVATE_WORDS_KEY);
      clearLookupContext(); state.progress = payload.progress; state.events = payload.events; state.quizMistakes = payload.quizMistakes; if (payload.privateWords) { state.privateWords = payload.privateWords; state.data.private = state.privateWords; } state.selected = payload.selected; state.mode = payload.mode; state.direction = payload.direction; state.directionRatio = payload.directionRatio; state.speechAccent = payload.speechAccent; state.autoPronounce = payload.autoPronounce; state.theme = payload.theme; state.dailyTarget = payload.dailyTarget; state.weights = payload.weights; state.customWeights = payload.customWeights; state.weightPreset = payload.weightPreset; state.parentBackupIds = payload.parentBackupIds;
      clearStorageOverflow();
      await getLearningStore()?.replaceLearningSnapshot(state.progress, state.events).catch(() => {});
      broadcastSnapshotChanged();
      document.querySelectorAll("[data-library]").forEach(input => { input.checked = state.selected.includes(input.dataset.library); });
      document.querySelectorAll("[data-mode]").forEach(button => button.classList.toggle("active", button.dataset.mode === state.mode));
      setText("mode-title", modeTitle(state.mode)); syncLoopReviewControls();
      state.queue = []; state.position = 0; state.loopReviewQueue = []; state.loopReviewPosition = 0; state.loopReviewReviewedCount = 0; state.loopReviewActive = false; state.revealed = false; state.quizAnswered = false; state.currentRated = false; state.exportPage = 1; state.exportQuery = ""; document.getElementById("export-search").value = "";
      rebuildSelectedWordIndex(); updateLibraryCounts(); renderPrivateWordList(); applyDailyTarget(state.dailyTarget, false); syncDirectionButtons(); syncSpeechControls(); syncTheme(); syncWeightControls(); setDefaultLoopReviewRange(); if (state.mode === LOOP_REVIEW_MODE) applyLoopReviewRange(); else refreshQueue(); updateStats(); renderResults(); renderQuizMistakes(); renderExportPreview(); setDataBackupStatus(`已导入 ${Object.keys(state.progress).length} 个词条、${state.events.length} 条记录和 ${state.privateWords.length} 个自建词`);
    } catch (error) { setDataBackupStatus(error.message || "导入失败，请选择 ELP 导出的 JSON 文件", false); }
    finally { if (operationStarted) endBackupOperation(quizPaused); }
  }

  function clearLearningData() {
    if (!confirm("确定清空本机学习记录吗？此操作不可撤销，建议先导出学习数据。")) return;
    clearLookupContext();
    state.progress = {}; state.events = []; state.quizMistakes = {}; state.parentBackupIds = [];
    clearStorageOverflow();
    getLearningStore()?.replaceLearningSnapshot({}, []).catch(() => {});
    saveProgress(); saveEvents(); saveQuizMistakes(); saveParentBackupIds();
    broadcastSnapshotChanged();
    refreshQueue(); updateStats(); renderQuizMistakes(); renderExportPreview();
    setDataBackupStatus("学习记录已清空");
  }

  document.getElementById("merge-dialog").addEventListener("cancel", event => { if (mergeBusy) event.preventDefault(); });
  document.getElementById("merge-dialog").addEventListener("close", () => { state.pendingMerge = null; });
  document.getElementById("export-learning-data").addEventListener("click", exportLearningData);
  document.getElementById("import-learning-data").addEventListener("click", () => document.getElementById("learning-data-file").click());
  document.getElementById("learning-data-file").addEventListener("change", event => { const file = event.target.files?.[0]; importLearningData(file); event.target.value = ""; });
  document.getElementById("merge-learning-data").addEventListener("click", () => document.getElementById("merge-learning-data-file").click());
  document.getElementById("merge-learning-data-file").addEventListener("change", event => { const file = event.target.files?.[0]; openMergePreview(file); event.target.value = ""; });
  document.getElementById("merge-confirm").addEventListener("click", confirmMerge);
  document.getElementById("merge-cancel").addEventListener("click", () => { state.pendingMerge = null; document.getElementById("merge-dialog").close(); });
  document.getElementById("merge-close").addEventListener("click", () => { state.pendingMerge = null; document.getElementById("merge-dialog").close(); });
  document.getElementById("clear-learning-data").addEventListener("click", clearLearningData);

  return { setDataBackupStatus };
}

export { createBackupUI };
