import { normalizeEventList, normalizeProgressMap } from "./learning-records.mjs";

const LEARNING_DB_NAME = "elp-learning-store-v1";
const LEARNING_DB_VERSION = 1;
const EVENTS_STORE = "events";
const PROGRESS_STORE = "progress";
const INDEXES_STORE = "derived_indexes";
const META_STORE = "meta";

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
    tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
  });
}

function openLearningDatabase(idb = globalThis.indexedDB) {
  if (!idb || typeof idb.open !== "function") return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const request = idb.open(LEARNING_DB_NAME, LEARNING_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(EVENTS_STORE)) db.createObjectStore(EVENTS_STORE, { keyPath: "eventId" });
      if (!db.objectStoreNames.contains(PROGRESS_STORE)) db.createObjectStore(PROGRESS_STORE, { keyPath: "key" });
      if (!db.objectStoreNames.contains(INDEXES_STORE)) db.createObjectStore(INDEXES_STORE, { keyPath: "libraryId" });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("无法打开本地学习数据库"));
  });
}

async function openLearningStore(idb = globalThis.indexedDB) {
  const db = await openLearningDatabase(idb);
  if (!db) return null;

  async function putLearningDelta(progressKey, progressItem, event, metaPatch = null) {
    const tx = db.transaction([PROGRESS_STORE, EVENTS_STORE, META_STORE], "readwrite");
    if (progressKey && progressItem) tx.objectStore(PROGRESS_STORE).put({ key: progressKey, ...progressItem });
    if (event?.eventId) tx.objectStore(EVENTS_STORE).put(event);
    tx.objectStore(META_STORE).put({ key: "learning", updatedAt: Date.now(), ...(metaPatch || {}) });
    await txDone(tx);
  }

  async function replaceLearningSnapshot(progressMap, eventsList, metaPatch = null) {
    const tx = db.transaction([PROGRESS_STORE, EVENTS_STORE, META_STORE], "readwrite");
    const progressStore = tx.objectStore(PROGRESS_STORE);
    const eventsStore = tx.objectStore(EVENTS_STORE);
    progressStore.clear();
    eventsStore.clear();
    Object.entries(progressMap || {}).forEach(([key, item]) => {
      if (item && typeof item === "object") progressStore.put({ key, ...item });
    });
    (Array.isArray(eventsList) ? eventsList : []).forEach(event => {
      if (event?.eventId) eventsStore.put(event);
    });
    tx.objectStore(META_STORE).put({
      key: "learning",
      updatedAt: Date.now(),
      eventCount: Array.isArray(eventsList) ? eventsList.length : 0,
      progressCount: Object.keys(progressMap || {}).length,
      ...(metaPatch || {})
    });
    await txDone(tx);
  }

  async function readLearningSnapshot() {
    const tx = db.transaction([PROGRESS_STORE, EVENTS_STORE, META_STORE], "readonly");
    const [progressRows, eventRows, meta] = await Promise.all([
      requestToPromise(tx.objectStore(PROGRESS_STORE).getAll()),
      requestToPromise(tx.objectStore(EVENTS_STORE).getAll()),
      requestToPromise(tx.objectStore(META_STORE).get("learning"))
    ]);
    await txDone(tx);
    const rawProgress = {};
    for (const row of progressRows) {
      if (!row?.key) continue;
      const { key, ...rest } = row;
      rawProgress[key] = rest;
    }
    const events = normalizeEventList(eventRows).sort((a, b) => a.timestamp - b.timestamp || String(a.eventId).localeCompare(String(b.eventId)));
    return { progress: normalizeProgressMap(rawProgress), events, meta: meta || null };
  }

  async function readDerivedIndex(libraryId, expectedSignature) {
    const tx = db.transaction([INDEXES_STORE], "readonly");
    const row = await requestToPromise(tx.objectStore(INDEXES_STORE).get(libraryId));
    await txDone(tx);
    if (!row || row.signature !== expectedSignature || !Array.isArray(row.records)) return null;
    return row;
  }

  async function writeDerivedIndex(libraryId, signature, records) {
    const tx = db.transaction([INDEXES_STORE], "readwrite");
    tx.objectStore(INDEXES_STORE).put({
      libraryId,
      signature,
      count: Array.isArray(records) ? records.length : 0,
      updatedAt: Date.now(),
      records
    });
    await txDone(tx);
  }

  async function clearDerivedIndex(libraryId) {
    const tx = db.transaction([INDEXES_STORE], "readwrite");
    if (libraryId) tx.objectStore(INDEXES_STORE).delete(libraryId);
    else tx.objectStore(INDEXES_STORE).clear();
    await txDone(tx);
  }

  function close() {
    try { db.close(); } catch { /* ignore */ }
  }

  return { putLearningDelta, replaceLearningSnapshot, readLearningSnapshot, readDerivedIndex, writeDerivedIndex, clearDerivedIndex, close };
}

function reconcileLearningRecords({ localProgress, localEvents, idbSnapshot, overflowed = false, localEmpty = false }) {
  const hasIdb = Boolean(idbSnapshot && (idbSnapshot.events.length > 0 || Object.keys(idbSnapshot.progress).length > 0));
  if (!hasIdb) return { source: "local", progress: localProgress, events: localEvents };
  if (overflowed || localEmpty) {
    return { source: "idb", progress: idbSnapshot.progress, events: idbSnapshot.events };
  }
  return { source: "local", progress: localProgress, events: localEvents };
}

async function estimateStorageUsage(nav = globalThis.navigator) {
  if (!nav?.storage || typeof nav.storage.estimate !== "function") return null;
  try {
    const estimate = await nav.storage.estimate();
    const usage = Number(estimate?.usage);
    const quota = Number(estimate?.quota);
    if (!Number.isFinite(usage) || !Number.isFinite(quota) || quota <= 0) return null;
    return { usage, quota, ratio: usage / quota };
  } catch {
    return null;
  }
}

export {
  LEARNING_DB_NAME,
  LEARNING_DB_VERSION,
  EVENTS_STORE,
  PROGRESS_STORE,
  INDEXES_STORE,
  META_STORE,
  openLearningDatabase,
  openLearningStore,
  reconcileLearningRecords,
  estimateStorageUsage
};
