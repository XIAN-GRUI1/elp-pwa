import { localDateTimeValue } from "./timeline-ui.mjs";

function parseDateTimeInput(dateValue, timeValue) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateValue || "").trim());
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(String(timeValue || "").trim());
  if (!dateMatch || !timeMatch) return null;
  const result = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]), Number(timeMatch[1]), Number(timeMatch[2]));
  return result.getFullYear() === Number(dateMatch[1])
    && result.getMonth() === Number(dateMatch[2]) - 1
    && result.getDate() === Number(dateMatch[3])
    && result.getHours() === Number(timeMatch[1])
    && result.getMinutes() === Number(timeMatch[2])
    ? result
    : null;
}

function createDateTimeDialogUI(deps) {
  const { state, setText, markLoopReviewRangeTouched, refreshQueue } = deps;

  function syncDateTimeDisplays() {
    ["loop-review-start", "loop-review-end", "export-start", "export-end", "spelling-learned-start", "spelling-learned-end"].forEach(id => {
      const value = document.getElementById(id)?.value;
      const display = document.querySelector(`[data-datetime-display="${id}"]`);
      if (display) display.textContent = value ? value.replace("T", " ") : "选择日期和时间";
    });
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

  function closeDateTimeDialog() {
    const dialog = document.getElementById("loop-review-datetime-dialog");
    if (dialog?.open) dialog.close();
  }

  function confirmDateTimeDialog() {
    const result = parseDateTimeInput(document.getElementById("loop-review-date")?.value, document.getElementById("loop-review-time")?.value);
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

  document.querySelectorAll("[data-datetime-target]").forEach(button => button.addEventListener("click", () => openDateTimeDialog(button.dataset.datetimeTarget)));
  document.getElementById("loop-review-datetime-confirm").addEventListener("click", confirmDateTimeDialog);
  document.getElementById("loop-review-datetime-cancel").addEventListener("click", closeDateTimeDialog);
  document.getElementById("loop-review-datetime-close").addEventListener("click", closeDateTimeDialog);

  return { syncDateTimeDisplays, openDateTimeDialog, closeDateTimeDialog, confirmDateTimeDialog, setDefaultLoopReviewRange, setDefaultSpellingDateRange, spellingDateRange };
}

export { parseDateTimeInput, createDateTimeDialogUI };
