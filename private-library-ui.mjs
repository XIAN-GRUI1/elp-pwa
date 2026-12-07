import { LIBRARIES } from "./vocabulary.mjs";
import { refreshStarMapMembers, renamePrivateStarEntry, previewPrivateStarRename, starWordKey } from "./star-map.mjs";
import { privateWordKey, splitPrivateValues, privatePairList, normalizePrivateWord, normalizePrivateWordList, parsePrivateTabular, parsePrivateJson } from "./private-words.mjs";
import { csvCell } from "./timeline-ui.mjs";

function createPrivateLibraryUI(deps) {
  const {
    state,
    PRIVATE_WORDS_KEY,
    STAR_PRIVATE_JOURNAL_KEY,
    setText,
    show,
    escapeHtml,
    withDataWriteLock,
    requireStarStore,
    getStarStore,
    getStarUi,
    recoverStarPrivateEdit,
    blockRestore,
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
  } = deps;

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
    state.privateSaving = true;
    document.getElementById("private-library-dialog").inert = true;
    try {
      await withDataWriteLock(async () => {
        requireStarStore();
        if (localStorage.getItem(PRIVATE_WORDS_KEY) !== state.privateStorageRaw) throw new Error("自建词库已在其他页面更新，请重新打开页面后重试。");
        const starStore = getStarStore();
        const starUi = getStarUi();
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
            blockRestore("自建词与星图保存的恢复尚未完成，请释放存储空间后重新打开页面；恢复完成前请勿继续操作。");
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
      const starUi = getStarUi();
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
      const rows = [["单词", "中文释义", "词性", "美式音标", "英式音标", "短语", "例句"]];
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

  return { syncPrivateLibraryReadiness, renderPrivateWordList, openPrivateLibrary };
}

export { createPrivateLibraryUI };
