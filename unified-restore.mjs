const JOURNAL_KEY = "elp-restore-journal-v1";
const ALLOWED_KEYS = new Set(["elp-progress-v1", "elp-events-v1", "elp-quiz-mistakes-v1", "elp-backup-lineage-v1", "elp-private-words-v1", "elp-daily-target-v1", "elp-direction-v1", "elp-direction-ratio-v1", "elp-speech-accent-v1", "elp-auto-pronounce-v1", "elp-theme-v1", "elp-library-weights-v1", "elp-library-custom-weights-v1"]);
function validateEntries(entries) {
  if (!Array.isArray(entries) || entries.some(item => !Array.isArray(item) || item.length !== 2 || !ALLOWED_KEYS.has(item[0]) || item[1] !== null && typeof item[1] !== "string") || new Set(entries.map(item => item[0])).size !== entries.length) throw new Error("统一恢复记录已损坏，请保留备份并停止操作。");
}
function applyEntries(storage, entries) {
  validateEntries(entries);
  for (const [key, value] of entries) if (storage.getItem(key) !== value) { if (value === null) storage.removeItem(key); else storage.setItem(key, value); }
}
function readUnifiedJournal(storage) {
  const raw = storage.getItem(JOURNAL_KEY); if (!raw) return null;
  const journal = JSON.parse(raw); if (Array.isArray(journal)) return null;
  if (journal?.version !== 2 || typeof journal.revisionId !== "string" || !journal.revisionId) throw new Error("统一恢复日志版本或提交编号无效。");
  validateEntries(journal.before); validateEntries(journal.after);
  if (JSON.stringify(journal.before.map(item => item[0])) !== JSON.stringify(journal.after.map(item => item[0]))) throw new Error("统一恢复日志的字段不一致。");
  return journal;
}
async function recoverUnifiedRestore(store, storage = localStorage) {
  const journal = readUnifiedJournal(storage); if (!journal) return;
  const committed = await store.hasRevision(journal.revisionId);
  applyEntries(storage, committed ? journal.after : journal.before); storage.removeItem(JOURNAL_KEY);
}
async function writeUnifiedRestore(store, expectedHead, payload, entries, details = {}, storage = localStorage) {
  validateEntries(entries);
  if (storage.getItem(JOURNAL_KEY) || storage.getItem("elp-star-private-journal-v1")) throw new Error("上次恢复尚未完成，请重新打开页面。");
  const before = entries.map(([key]) => [key, storage.getItem(key)]); let prepared = false;
  try {
    const next = await store.restore(expectedHead, payload, {
      details,
      prepare(revisionId) {
        if (before.some(([key, value]) => storage.getItem(key) !== value)) throw new Error("本机记录已经变化，请重新预览。");
        storage.setItem(JOURNAL_KEY, JSON.stringify({ version: 2, revisionId, before, after: entries })); prepared = true;
        applyEntries(storage, entries);
      },
      rollback() { if (prepared) { applyEntries(storage, before); storage.removeItem(JOURNAL_KEY); } }
    });
    await recoverUnifiedRestore(store, storage); return next;
  } catch (error) {
    if (storage.getItem(JOURNAL_KEY)) error.recoveryRequired = true;
    throw error;
  }
}
export { recoverUnifiedRestore, writeUnifiedRestore, readUnifiedJournal };
