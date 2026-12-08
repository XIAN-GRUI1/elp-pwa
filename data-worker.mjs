import { mergeLibraryEntries } from "./vocabulary.mjs";
import { buildLibrarySearchRecords, libraryContentSignature, matchedSearchEntries, matchingSearchSources } from "./search.mjs";
import { openLearningStore } from "./learning-store.mjs";

const indexes = new Map();
let storePromise = null;

function getStore() {
  if (!storePromise) storePromise = openLearningStore().catch(() => null);
  return storePromise;
}

async function handleMessage(message) {
  const { type } = message;
  if (type === "merge-library") {
    const merged = mergeLibraryEntries(message.entries || []);
    return { libraryId: message.libraryId, entries: merged };
  }
  if (type === "index-library") {
    const libraryId = message.libraryId;
    const entries = Array.isArray(message.entries) ? message.entries : [];
    const signature = message.signature || libraryContentSignature(libraryId, entries);
    const started = performance.now();
    const store = await getStore();
    if (store && libraryId !== "private") {
      try {
        const cached = await store.readDerivedIndex(libraryId, signature);
        if (cached && Array.isArray(cached.records)) {
          indexes.set(libraryId, { signature, records: cached.records });
          return { libraryId, signature, count: cached.records.length, fromCache: true, durationMs: Math.round((performance.now() - started) * 10) / 10 };
        }
      } catch { /* Fall back to rebuilding index. */ }
    }
    const records = buildLibrarySearchRecords(libraryId, entries);
    indexes.set(libraryId, { signature, records });
    if (store && libraryId !== "private" && records.length > 0) {
      store.writeDerivedIndex(libraryId, signature, records).catch(() => {});
    }
    return { libraryId, signature, count: records.length, fromCache: false, durationMs: Math.round((performance.now() - started) * 10) / 10 };
  }
  if (type === "search") {
    const started = performance.now();
    const selected = Array.isArray(message.selected) ? message.selected : [];
    const combined = [];
    for (const libraryId of selected) {
      const item = indexes.get(libraryId);
      if (item?.records?.length) {
        for (let i = 0; i < item.records.length; i += 1) combined.push(item.records[i]);
      }
    }
    const offset = Math.max(0, Number(message.offset) || 0);
    const limit = Math.max(1, Number(message.limit) || 10);
    const { entries, total } = matchedSearchEntries(combined, message.query, offset + limit, Boolean(message.exact), message.logic || "all");
    const pageHits = entries.slice(offset, offset + limit).map(entry => ({
      word: entry.word,
      source: entry.source,
      sources: matchingSearchSources(entry.fields, message.query, Boolean(message.exact))
    }));
    return { total, pageHits, durationMs: Math.round((performance.now() - started) * 10) / 10 };
  }
  if (type === "remove-library") {
    indexes.delete(message.libraryId);
    return { libraryId: message.libraryId };
  }
  throw new Error(`Unknown data worker message: ${type}`);
}

self.addEventListener("message", async event => {
  const { id } = event.data || {};
  try {
    const result = await handleMessage(event.data || {});
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || String(error) });
  }
});
