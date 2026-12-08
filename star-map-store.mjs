import { normalizePrivateWordList } from "./private-words.mjs";
import { createStarMap, validateStarMap } from "./star-map.mjs";
import { stableUniverseLayout, universeTopology } from "./star-universe-layout.mjs";
import { stableStarLayout } from "./star-network-layout.mjs";

const STATE_FORMAT = "elp-star-map-state";
const BACKUP_FORMAT = "elp-star-map-backup";
const COLLECTIONS = ["groups", "entries", "types", "links"];
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const check = (condition, message) => { if (!condition) throw new Error(message); };
const canonical = value => JSON.stringify(sortKeys(value));
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (object(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])]));
  return value;
}
function graphKey(graph) {
  return canonical({ ...graph, ...Object.fromEntries(COLLECTIONS.map(key => [key, [...graph[key]].sort((a, b) => a.id.localeCompare(b.id))])) });
}
function validateRecord(record) {
  check(object(record) && record.format === STATE_FORMAT && record.version === 1
    && typeof record.graphId === "string" && record.graphId.length > 0
    && typeof record.headRevisionId === "string" && record.headRevisionId.length > 0, "星图保存记录已损坏或版本不兼容，未覆盖。");
  validateStarMap(record.graph);
  return record;
}
function graphChanges(before, after) {
  return COLLECTIONS.flatMap(collection => {
    const left = new Map(before[collection].map(item => [item.id, item]));
    const right = new Map(after[collection].map(item => [item.id, item]));
    return [...new Set([...left.keys(), ...right.keys()])].filter(id => canonical(left.get(id)) !== canonical(right.get(id))).map(id => ({ collection, id, before: left.get(id) ?? null, after: right.get(id) ?? null }));
  });
}
function replayChanges(graph, changes) {
  check(Array.isArray(changes), "星图变更记录已损坏。");
  const next = structuredClone(graph), seen = new Set();
  for (const change of changes) {
    check(object(change) && COLLECTIONS.includes(change.collection) && typeof change.id === "string"
      && Object.hasOwn(change, "before") && Object.hasOwn(change, "after")
      && (change.before === null || object(change.before) && change.before.id === change.id)
      && (change.after === null || object(change.after) && change.after.id === change.id), "星图变更字段已损坏。");
    const key = JSON.stringify([change.collection, change.id]);
    check(!seen.has(key), "同次变更重复修改同一对象。"); seen.add(key);
    const rows = next[change.collection], index = rows.findIndex(item => item.id === change.id);
    check(canonical(index < 0 ? null : rows[index]) === canonical(change.before), "星图历史前置状态不匹配。");
    if (change.after === null) { if (index >= 0) rows.splice(index, 1); }
    else if (index < 0) rows.push(structuredClone(change.after));
    else rows[index] = structuredClone(change.after);
  }
  return validateStarMap(next);
}
function inspectStarBackup(payload) {
  check(object(payload) && payload.format === BACKUP_FORMAT && [1, 2].includes(payload.version) && Array.isArray(payload.history), "不是兼容的独立星图备份。");
  const record = validateRecord(payload.record), revisions = new Map();
  for (const revision of payload.history) {
    check(object(revision) && typeof revision.id === "string" && revision.id.length > 0 && revision.graphId === record.graphId
      && Array.isArray(revision.parents) && revision.parents.every(id => typeof id === "string") && new Set(revision.parents).size === revision.parents.length && !revisions.has(revision.id), "星图历史编号重复或来源不匹配。");
    if (revision.details?.privateWordsAfter !== undefined) {
      const words = revision.details.privateWordsAfter;
      check(Array.isArray(words) && words.every(word => object(word) && typeof word.word === "string" && Array.isArray(word.translations)) && normalizePrivateWordList(words).length === words.length, "自建词历史检查点已损坏。");
    }
    revisions.set(revision.id, revision);
  }
  const graphs = new Map(), pending = [...revisions.values()];
  while (pending.length) {
    let progressed = false;
    for (let i = pending.length - 1; i >= 0; i--) {
      const revision = pending[i];
      if (!revision.parents.length) {
        check(revision.id === record.graphId && revision.checkpoint, "星图共同起点无效。");
        graphs.set(revision.id, validateStarMap(revision.checkpoint));
      } else {
        check(revision.parents.length <= (payload.version === 1 ? 1 : 2) && !revision.checkpoint, "此版本不支持该星图历史结构。");
        if (!revision.parents.every(id => graphs.has(id))) continue;
        graphs.set(revision.id, replayChanges(graphs.get(revision.parents[0]), revision.changes));
      }
      pending.splice(i, 1); progressed = true;
    }
    check(progressed, "星图历史不完整或存在循环，未恢复。");
  }
  check(graphs.has(record.headRevisionId) && graphKey(graphs.get(record.headRevisionId)) === graphKey(record.graph), "星图快照与历史不一致。");
  return { revisions, graphs };
}
function validateStarBackup(payload) { inspectStarBackup(payload); return structuredClone(payload); }

function openStarMapStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("elp-star-map", 2);
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("graphs")) db.createObjectStore("graphs");
      if (!db.objectStoreNames.contains("revisions")) db.createObjectStore("revisions", { keyPath: "id" });
      if (!db.objectStoreNames.contains("views")) db.createObjectStore("views");
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => { blocked = true; reject(new Error("星图数据库正被其他页面占用，请关闭旧页面后重试。")); };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(storeFor(db));
    };
  });
}
function storeFor(db) {
  function transaction(mode, run) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["graphs", "revisions"], mode);
      let result, failure, rollback;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => {
        try { rollback?.(); } catch (error) { failure = error; }
        reject(failure || tx.error || new Error("星图事务已中止，未保存。"));
      };
      tx.onerror = () => {};
      const fail = error => { failure = error; tx.abort(); };
      try { run(tx, value => { result = value; }, fail, callback => { rollback = callback; }); }
      catch (error) { fail(error); }
    });
  }
  function read() {
    return transaction("readwrite", (tx, result, fail) => {
      const rows = tx.objectStore("graphs"), request = rows.get("main");
      request.onsuccess = () => {
        try {
          if (request.result) { result(structuredClone(validateRecord(request.result))); return; }
          const graphId = crypto.randomUUID(), graph = createStarMap();
          const record = { format: STATE_FORMAT, version: 1, graphId, headRevisionId: graphId, graph };
          rows.put(record, "main");
          tx.objectStore("revisions").add({ id: graphId, graphId, parents: [], checkpoint: graph, createdAt: Date.now() });
          result(record);
        } catch (error) { fail(error); }
      };
    });
  }
  function commit(expectedHead, update, hooks = {}) {
    return transaction("readwrite", (tx, result, fail, setRollback) => {
      const rows = tx.objectStore("graphs"), request = rows.get("main");
      request.onsuccess = () => {
        try {
          const current = validateRecord(request.result);
          check(current.headRevisionId === expectedHead, "星图已在其他页面更新，请刷新星图或重新打开建链窗口后重试。");
          const graph = validateStarMap(update(structuredClone(current.graph)));
          const id = crypto.randomUUID();
          if (hooks.rollback) setRollback(hooks.rollback);
          hooks.prepare?.(id);
          const revision = { id, graphId: current.graphId, parents: [current.headRevisionId], createdAt: Date.now(), changes: graphChanges(current.graph, graph), details: hooks.details || {} };
          const next = { ...current, headRevisionId: id, graph };
          tx.objectStore("revisions").add(revision); rows.put(next, "main"); result(next);
        } catch (error) { fail(error); }
      };
    });
  }
  function hasRevision(id) {
    return transaction("readonly", (tx, result) => {
      const request = tx.objectStore("revisions").get(id);
      request.onsuccess = () => result(!!request.result);
    });
  }
  function backup() {
    return transaction("readonly", (tx, result, fail) => {
      const a = tx.objectStore("graphs").get("main"), b = tx.objectStore("revisions").getAll();
      let record, history;
      const finish = () => {
        if (!record || !history) return;
        try { result(validateStarBackup({ format: BACKUP_FORMAT, version: 2, exportedAt: new Date().toISOString(), record, history: history.filter(revision => revision.graphId === record.graphId) })); }
        catch (error) { fail(error); }
      };
      a.onsuccess = () => { record = a.result; finish(); }; b.onsuccess = () => { history = b.result; finish(); };
    });
  }
  function restore(expectedHead, payload, hooks = {}) {
    const validated = validateStarBackup(payload);
    return transaction("readwrite", (tx, result, fail, setRollback) => {
      const rows = tx.objectStore("graphs"), revisions = tx.objectStore("revisions"), request = rows.get("main");
      request.onsuccess = () => {
        try {
          check(validateRecord(request.result).headRevisionId === expectedHead, "星图已在其他页面更新，请重新预览恢复。");
          for (const revision of validated.history) {
            const existing = revisions.get(revision.id);
            existing.onsuccess = () => {
              try { check(!existing.result || canonical(existing.result) === canonical(revision), "相同历史编号的内容不同，未恢复。"); revisions.put(revision); }
              catch (error) { fail(error); }
            };
          }
          const id = crypto.randomUUID(), next = { ...validated.record, headRevisionId: id };
          if (hooks.rollback) setRollback(hooks.rollback);
          hooks.prepare?.(id);
          revisions.add({ id, graphId: next.graphId, parents: [validated.record.headRevisionId], changes: [], createdAt: Date.now(), details: { kind: "restore", ...hooks.details } });
          rows.put(next, "main"); result(next);
        } catch (error) { fail(error); }
      };
    });
  }
  function view(graphId, saved = undefined, mode = "flat") {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(["graphs", "views"], saved === undefined ? "readonly" : "readwrite");
      let value, failure;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(failure || tx.error || new Error("星网布局未保存。"));
      tx.onerror = () => {};
      const current = tx.objectStore("graphs").get("main");
      current.onsuccess = () => {
        if (current.result?.graphId !== graphId) { failure = new Error("当前星图已被替换，请刷新后重试。"); tx.abort(); return; }
        const key = graphId + ":" + mode, rows = tx.objectStore("views");
        if (saved === undefined) {
          const request = rows.get(key); request.onsuccess = () => { value = request.result ?? null; };
        } else {
          const previous = rows.get(key);
          previous.onsuccess = () => {
            if (mode === "universe") {
              if (saved.signature !== universeTopology(current.result.graph).signature) { failure = new Error("三维布局对应的关系已改变，请刷新后保存。"); tx.abort(); return; }
              value = stableUniverseLayout(current.result.graph, { ...previous.result, ...saved, positions: { ...saved.positions, ...previous.result?.positions } });
            } else value = { ...structuredClone(saved), positions: stableStarLayout(current.result.graph, { ...saved.positions, ...previous.result?.positions }) };
            rows.put(value, key);
          };
        }
      };
    });
  }
  return { read, commit, hasRevision, backup, restore, readView: graphId => view(graphId), saveView: (graphId, saved) => view(graphId, saved), readUniverseView: graphId => view(graphId, undefined, "universe"), saveUniverseView: (graphId, saved) => view(graphId, saved, "universe"), close: () => db.close() };
}
export { openStarMapStore, validateStarBackup, inspectStarBackup, graphChanges, replayChanges, canonical, graphKey };
