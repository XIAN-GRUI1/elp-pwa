import { mergeLibraryEntries } from "./vocabulary.mjs";
import { buildLibrarySearchRecords, libraryContentSignature, matchedSearchEntries, matchingSearchSources } from "./search.mjs";
import { openLearningStore } from "./learning-store.mjs";

const CHUNK_SIZE = 400;

function yieldToMain() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

async function buildRecordsChunked(libraryId, entries) {
  if (!Array.isArray(entries) || !entries.length) return [];
  if (entries.length <= CHUNK_SIZE) return buildLibrarySearchRecords(libraryId, entries);
  const result = [];
  for (let start = 0; start < entries.length; start += CHUNK_SIZE) {
    const chunk = buildLibrarySearchRecords(libraryId, entries.slice(start, start + CHUNK_SIZE));
    for (let i = 0; i < chunk.length; i += 1) result.push(chunk[i]);
    if (start + CHUNK_SIZE < entries.length) await yieldToMain();
  }
  return result;
}

function createDataClient(options = {}) {
  const WorkerCtor = options.Worker ?? globalThis.Worker;
  const workerUrl = options.workerUrl ?? new URL("./data-worker.mjs", import.meta.url);
  const perf = { mode: "main", timings: {}, cacheHits: 0, cacheMisses: 0, lastSearchMs: 0 };
  const fallbackIndexes = new Map();
  const indexedSignatures = new Map();
  let worker = null;
  let workerBroken = false;
  let nextId = 1;
  const pending = new Map();
  let fallbackStorePromise = null;

  function getFallbackStore() {
    if (!fallbackStorePromise) fallbackStorePromise = openLearningStore().catch(() => null);
    return fallbackStorePromise;
  }

  function disableWorker(reason) {
    workerBroken = true;
    perf.mode = "main-fallback";
    if (worker) {
      try { worker.terminate(); } catch { /* ignore */ }
      worker = null;
    }
    for (const [, entry] of pending) entry.reject(new Error(reason || "Worker unavailable"));
    pending.clear();
  }

  function ensureWorker() {
    if (workerBroken || typeof WorkerCtor !== "function") return null;
    if (worker) return worker;
    try {
      worker = new WorkerCtor(workerUrl, { type: "module" });
      perf.mode = "worker";
      worker.addEventListener("message", event => {
        const { id, ok, result, error } = event.data || {};
        const waiter = pending.get(id);
        if (!waiter) return;
        pending.delete(id);
        if (ok) waiter.resolve(result);
        else waiter.reject(new Error(error || "Worker task failed"));
      });
      worker.addEventListener("error", event => {
        disableWorker(event?.message || "Worker error");
      });
      return worker;
    } catch {
      workerBroken = true;
      perf.mode = "main-fallback";
      return null;
    }
  }

  function callWorker(payload) {
    const active = ensureWorker();
    if (!active) return Promise.reject(new Error("Worker unavailable"));
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      try {
        active.postMessage({ ...payload, id });
      } catch (error) {
        pending.delete(id);
        disableWorker(error?.message);
        reject(error);
      }
    });
  }

  async function mergeLibrary(libraryId, entries) {
    const started = performance.now();
    try {
      const result = await callWorker({ type: "merge-library", libraryId, entries });
      perf.timings[`merge:${libraryId}`] = Math.round((performance.now() - started) * 10) / 10;
      return result.entries;
    } catch {
      const merged = mergeLibraryEntries(entries);
      perf.timings[`merge:${libraryId}`] = Math.round((performance.now() - started) * 10) / 10;
      return merged;
    }
  }

  async function indexLibrary(libraryId, entries) {
    const list = Array.isArray(entries) ? entries : [];
    const signature = libraryContentSignature(libraryId, list);
    if (indexedSignatures.get(libraryId) === signature) {
      return { libraryId, signature, count: list.length, skipped: true };
    }
    const started = performance.now();
    try {
      const result = await callWorker({ type: "index-library", libraryId, entries: list, signature });
      indexedSignatures.set(libraryId, signature);
      if (result.fromCache) perf.cacheHits += 1;
      else perf.cacheMisses += 1;
      perf.timings[`index:${libraryId}`] = Math.round((performance.now() - started) * 10) / 10;
      return result;
    } catch {
      const store = await getFallbackStore();
      let records = null;
      let fromCache = false;
      if (store && libraryId !== "private") {
        try {
          const cached = await store.readDerivedIndex(libraryId, signature);
          if (cached?.records) { records = cached.records; fromCache = true; }
        } catch { /* ignore */ }
      }
      if (!records) {
        records = await buildRecordsChunked(libraryId, list);
        if (store && libraryId !== "private" && records.length > 0) {
          store.writeDerivedIndex(libraryId, signature, records).catch(() => {});
        }
      }
      fallbackIndexes.set(libraryId, { signature, records });
      indexedSignatures.set(libraryId, signature);
      if (fromCache) perf.cacheHits += 1;
      else perf.cacheMisses += 1;
      perf.timings[`index:${libraryId}`] = Math.round((performance.now() - started) * 10) / 10;
      return { libraryId, signature, count: records.length, fromCache };
    }
  }

  async function syncLibrariesToFallback(dataByLibrary, selected) {
    for (const libraryId of selected) {
      const entries = dataByLibrary?.[libraryId] || [];
      const signature = libraryContentSignature(libraryId, entries);
      if (fallbackIndexes.get(libraryId)?.signature !== signature) {
        const records = await buildRecordsChunked(libraryId, entries);
        fallbackIndexes.set(libraryId, { signature, records });
      }
    }
  }

  async function search({ query, selected, offset = 0, limit = 10, exact = false, logic = "all", dataByLibrary = null }) {
    const started = performance.now();
    try {
      const result = await callWorker({ type: "search", query, selected, offset, limit, exact, logic });
      perf.lastSearchMs = Math.round((performance.now() - started) * 10) / 10;
      return result;
    } catch {
      if (dataByLibrary) await syncLibrariesToFallback(dataByLibrary, selected);
      const combined = [];
      for (const libraryId of selected) {
        const item = fallbackIndexes.get(libraryId);
        if (item?.records?.length) {
          for (let i = 0; i < item.records.length; i += 1) combined.push(item.records[i]);
        }
      }
      const { entries, total } = matchedSearchEntries(combined, query, offset + limit, exact, logic);
      const pageHits = entries.slice(offset, offset + limit).map(entry => ({
        word: entry.word,
        source: entry.source,
        sources: matchingSearchSources(entry.fields, query, exact)
      }));
      perf.lastSearchMs = Math.round((performance.now() - started) * 10) / 10;
      return { total, pageHits, durationMs: perf.lastSearchMs };
    }
  }

  function dispose() {
    disableWorker("Disposed");
    fallbackIndexes.clear();
    indexedSignatures.clear();
  }

  return { mergeLibrary, indexLibrary, search, dispose, getMetrics: () => structuredClone(perf) };
}

export { createDataClient };
