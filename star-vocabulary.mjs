import { LIBRARIES, DICT_FILES, loadBuiltInLibrary, mergeLibraryEntries, queryVocabulary } from "./vocabulary.mjs";
import { normalizePrivateWordList } from "./private-words.mjs";

function createStarVocabulary(onChange = () => {}) {
  const data = {}, statuses = Object.fromEntries(Object.keys(LIBRARIES).map(id => [id, "pending"]));
  const supplements = Object.fromEntries(Object.keys(DICT_FILES).map(id => [id, "pending"]));
  let running = null, privateRaw = null;
  async function fetchFile(file) {
    const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(file, { signal: controller.signal });
      if (response.ok && "caches" in globalThis) {
        try { await (await caches.open("elp-pwa-data-v1")).put(new URL(file, location.href), response.clone()); }
        catch (error) { console.warn("星网词库缓存失败", error); }
      }
      return response;
    } finally { clearTimeout(timeout); }
  }
  function readPrivate() {
    const raw = localStorage.getItem("elp-private-words-v1");
    const parsed = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("自建词库数据损坏，请返回学习页检查。");
    data.private = normalizePrivateWordList(parsed); statuses.private = "loaded"; privateRaw = raw;
  }
  async function load() {
    if (running) return running;
    running = (async () => {
      try { readPrivate(); } catch { statuses.private = "failed"; }
      await Promise.all(Object.keys(LIBRARIES).filter(id => id !== "private").map(async id => {
        if (statuses[id] !== "loaded") {
          statuses[id] = "loading"; onChange();
          const rows = await loadBuiltInLibrary(id, fetchFile);
          if (!rows) { statuses[id] = "failed"; onChange(); return; }
          data[id] = rows; statuses[id] = "loaded";
        }
        if (DICT_FILES[id] && supplements[id] !== "loaded") {
          supplements[id] = "loading";
          try {
            const response = await fetchFile(DICT_FILES[id]);
            if (!response.ok) throw new Error("词库加载失败");
            const rows = await response.json();
            if (!Array.isArray(rows)) throw new Error("词库格式错误");
            data[id] = mergeLibraryEntries([...data[id], ...rows]); supplements[id] = "loaded";
          } catch { supplements[id] = "failed"; }
        }
        onChange();
      }));
      onChange();
    })().finally(() => { running = null; });
    return running;
  }
  function query(word) {
    const result = queryVocabulary(data, statuses, word);
    return { ...result, missingSupplements: Object.keys(supplements).filter(id => supplements[id] !== "loaded") };
  }
  return { data, statuses, supplements, load, query, readPrivate, get privateRaw() { return privateRaw; } };
}
export { createStarVocabulary };
