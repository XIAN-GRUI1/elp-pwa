function csvCell(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

function ratingLabel(rating) {
  return ({ easy: "认识", mid: "模糊", hard: "不认识", skip: "跳过" })[rating] || rating;
}

function localDateTimeValue(date) {
  const pad = value => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function createTimelineUI(deps) {
  const {
    state,
    exportPageSize,
    exportRatings,
    selectedWordFor,
    meanings,
    escapeHtml,
    setText,
    setStatus,
    todayKey,
    syncDateTimeDisplays,
    syncExportEndToNow
  } = deps;

  function setDefaultExportRange() {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    state.exportEndAuto = true;
    document.getElementById("export-start").value = localDateTimeValue(start);
    document.getElementById("export-end").value = localDateTimeValue(now);
    syncDateTimeDisplays();
  }

  function exportEvents() {
    const startValue = document.getElementById("export-start").value;
    const endValue = document.getElementById("export-end").value;
    const start = new Date(startValue).getTime();
    const end = new Date(endValue).getTime();
    if (!startValue || !endValue || Number.isNaN(start) || Number.isNaN(end) || start > end) return [];
    return state.events.filter(event => event.timestamp >= start && event.timestamp <= end).sort((a, b) => a.timestamp - b.timestamp);
  }

  function eventRows(events = exportEvents()) {
    const byWord = new Map();
    events.forEach(event => {
      const word = selectedWordFor(event.word, event.source);
      if (word) byWord.set(word.word, { word, rating: event.rating, timestamp: event.timestamp });
    });
    return [...byWord.values()];
  }

  function rowData(item) {
    const phrases = (item.word.phrases || []).map(phrase => `${phrase.phrase}：${phrase.translation}`);
    return { word: item.word.word, rating: ratingLabel(item.rating), meanings: meanings(item.word).join("；"), phrases: phrases.join("；") || "—" };
  }

  function filteredExportRows(rows) {
    const query = state.exportQuery.trim().toLowerCase();
    return rows.filter(item => {
      if (!state.exportRatings.includes(item.rating)) return false;
      if (!query) return true;
      const row = rowData(item);
      return [row.word, row.meanings, row.phrases].join(" ").toLowerCase().includes(query);
    });
  }

  function renderExportPreview() {
    const events = exportEvents();
    const rows = eventRows(events);
    const visibleRows = filteredExportRows(rows);
    const totalPages = Math.ceil(visibleRows.length / exportPageSize);
    state.exportPage = totalPages ? Math.min(Math.max(1, state.exportPage), totalPages) : 1;
    const pageStart = (state.exportPage - 1) * exportPageSize;
    const pageRows = visibleRows.slice(pageStart, pageStart + exportPageSize);
    const hasFilters = state.exportQuery.trim() || state.exportRatings.length !== exportRatings.length;
    setText("export-summary", hasFilters ? `${events.length} 次学习，${visibleRows.length} 个匹配词` : `${events.length} 次学习，${rows.length} 个词`);
    const preview = document.getElementById("export-preview");
    preview.innerHTML = pageRows.length
      ? pageRows.map(item => {
          const row = rowData(item);
          return `<tr><td>${escapeHtml(row.word)}</td><td>${escapeHtml(row.rating)}</td><td>${escapeHtml(row.meanings)}</td><td>${escapeHtml(row.phrases)}</td></tr>`;
        }).join("")
      : '<tr><td colspan="4">所选条件下没有学习记录</td></tr>';
    setText("export-page-info", totalPages ? `第 ${state.exportPage} / ${totalPages} 页 · 每页 ${exportPageSize} 条` : "第 0 / 0 页");
    const pageInput = document.getElementById("export-page-input");
    pageInput.value = String(state.exportPage);
    pageInput.max = String(Math.max(1, totalPages));
    document.getElementById("export-prev").disabled = !totalPages || state.exportPage <= 1;
    document.getElementById("export-next").disabled = !totalPages || state.exportPage >= totalPages;
  }

  function exportCsv() {
    syncExportEndToNow();
    const rows = filteredExportRows(eventRows()).map(rowData);
    if (!rows.length) { setStatus("当前筛选范围没有记录", false); return; }
    const header = ["词汇", "掌握程度", "释义", "常用短语"];
    const content = String.fromCharCode(0xfeff) + [header, ...rows.map(row => [row.word, row.rating, row.meanings, row.phrases])]
      .map(row => row.map(csvCell).join(","))
      .join(String.fromCharCode(13, 10));
    const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `ELP-学习词汇-${todayKey()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setStatus(`已导出 ${rows.length} 个词`);
  }

  function setExportPage(page) {
    const totalPages = Math.ceil(filteredExportRows(eventRows()).length / exportPageSize);
    state.exportPage = totalPages ? Math.min(Math.max(1, Math.round(Number(page) || 1)), totalPages) : 1;
    renderExportPreview();
  }

  document.getElementById("export-refresh").addEventListener("click", () => { syncExportEndToNow(); state.exportPage = 1; renderExportPreview(); });
  document.getElementById("export-csv").addEventListener("click", exportCsv);
  document.getElementById("export-start").addEventListener("change", () => { state.exportPage = 1; renderExportPreview(); });
  document.getElementById("export-end").addEventListener("change", () => { state.exportPage = 1; renderExportPreview(); });
  document.getElementById("export-search").addEventListener("input", event => { state.exportQuery = event.target.value; state.exportPage = 1; renderExportPreview(); });
  document.querySelectorAll("[data-export-rating]").forEach(input => input.addEventListener("change", () => {
    state.exportRatings = [...document.querySelectorAll("[data-export-rating]:checked")].map(item => item.value);
    state.exportPage = 1;
    renderExportPreview();
  }));
  document.getElementById("export-prev").addEventListener("click", () => setExportPage(state.exportPage - 1));
  document.getElementById("export-next").addEventListener("click", () => setExportPage(state.exportPage + 1));
  document.getElementById("export-page-go").addEventListener("click", () => setExportPage(document.getElementById("export-page-input").value));
  document.getElementById("export-page-input").addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (event.isComposing || event.keyCode === 229) return;
    setExportPage(event.target.value);
  });

  return { setDefaultExportRange, renderExportPreview, exportCsv, setExportPage };
}

export { csvCell, ratingLabel, localDateTimeValue, createTimelineUI };
