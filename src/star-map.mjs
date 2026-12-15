import { LIBRARIES } from "./vocabulary.mjs";

const STAR_MAP_FORMAT = "elp-star-map";
const STAR_MAP_VERSION = 1;
const DEFAULT_STAR_TYPES = Object.freeze([
  Object.freeze({ id: "type:synonym", name: "近义链接" }),
  Object.freeze({ id: "type:antonym", name: "反义链接" })
]);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const requireValue = (condition, message) => { if (!condition) throw new Error(message); };
const hasText = value => typeof value === "string" && value.trim().length > 0;
// Deliberately no NFKC or Unicode case folding: only English A-Z ignore case.
function starWordKey(word) {
  requireValue(typeof word === "string", "星图拼写必须是文本。");
  const key = word.trim().replace(/[A-Z]/g, letter => letter.toLowerCase());
  requireValue(key.length > 0, "星图拼写不能为空。");
  return key;
}
const groupIdFor = key => `group:${encodeURIComponent(key)}`;
const entryIdFor = (source, key) => `entry:${encodeURIComponent(source)}:${encodeURIComponent(key)}`;
const pairKey = (left, right) => JSON.stringify([left, right].sort());
const linkKey = link => JSON.stringify([[link.fromId, link.toId].sort(), link.typeId]);
const typeNameKey = name => starWordKey(name);
const newId = prefix => `${prefix}:${globalThis.crypto.randomUUID()}`;

function createStarMap() {
  return { format: STAR_MAP_FORMAT, version: STAR_MAP_VERSION, groups: [], entries: [], types: DEFAULT_STAR_TYPES.map(type => ({ ...type })), links: [] };
}

function snapshotFor(entry) {
  requireValue(isObject(entry) && hasText(entry.word), "具体词条缺少拼写。");
  const translations = entry.translations ?? [];
  requireValue(Array.isArray(translations) && translations.every(item => isObject(item) && typeof item.translation === "string" && (item.type === undefined || typeof item.type === "string")), "具体词条释义已损坏。");
  const rawPhonetics = entry.phonetics ?? {};
  requireValue(isObject(rawPhonetics), "具体词条音标已损坏。");
  const phonetics = Object.fromEntries(Object.entries(rawPhonetics).map(([key, value]) => [key, Array.isArray(value) && value.every(item => typeof item === "string") ? value.join("; ") : value]));
  requireValue(isObject(phonetics) && [phonetics.us, phonetics.uk].every(value => value === undefined || typeof value === "string"), "具体词条音标已损坏。");
  const sourceBooks = entry.sourceBooks ?? [];
  requireValue(Array.isArray(sourceBooks) && sourceBooks.every(value => typeof value === "string"), "具体词条来源已损坏。");
  return {
    word: entry.word.trim(),
    translations: translations.map(item => ({ translation: item.translation, type: item.type ?? "" })),
    phonetics: { us: phonetics.us ?? "", uk: phonetics.uk ?? "" },
    sourceBooks: [...sourceBooks]
  };
}

// Strict validation; callers must never replace damaged or future data with an empty map.
function validateStarMap(graph) {
  requireValue(isObject(graph) && graph.format === STAR_MAP_FORMAT && graph.version === STAR_MAP_VERSION, "不兼容的星图数据版本。");
  const indexes = {};
  for (const collection of ["groups", "entries", "types", "links"]) {
    requireValue(Array.isArray(graph[collection]), `星图 ${collection} 字段已损坏。`);
    const index = new Map();
    for (const item of graph[collection]) {
      requireValue(isObject(item) && hasText(item.id) && !index.has(item.id), `星图 ${collection} 存在无效或重复编号。`);
      index.set(item.id, item);
    }
    indexes[collection] = index;
  }
  const groupKeys = new Set();
  for (const group of graph.groups) {
    requireValue(hasText(group.key) && hasText(group.word) && starWordKey(group.word) === group.key && group.id === groupIdFor(group.key) && !groupKeys.has(group.key), "词群身份或拼写不一致。");
    groupKeys.add(group.key);
  }
  const entryCounts = new Map();
  for (const entry of graph.entries) {
    requireValue(typeof entry.source === "string" && Object.hasOwn(LIBRARIES, entry.source) && hasText(entry.key) && entry.id === entryIdFor(entry.source, entry.key), "具体词条身份或词库来源无效。");
    const group = indexes.groups.get(entry.groupId);
    requireValue(group && group.key === entry.key, "具体词条指向不存在或不匹配的词群。");
    const snapshot = entry.snapshot;
    requireValue(isObject(snapshot) && hasText(snapshot.word) && snapshot.word === snapshot.word.trim()
      && Array.isArray(snapshot.translations) && snapshot.translations.every(item => isObject(item) && typeof item.translation === "string" && typeof item.type === "string")
      && isObject(snapshot.phonetics) && typeof snapshot.phonetics.us === "string" && typeof snapshot.phonetics.uk === "string"
      && Array.isArray(snapshot.sourceBooks) && snapshot.sourceBooks.every(value => typeof value === "string"), "具体词条快照已损坏。");
    requireValue(starWordKey(snapshot.word) === entry.key, "具体词条快照与身份不一致。");
    entryCounts.set(entry.groupId, (entryCounts.get(entry.groupId) || 0) + 1);
  }
  requireValue(graph.groups.every(group => entryCounts.has(group.id)), "词群缺少具体词条。");
  const typeNames = new Set();
  for (const type of graph.types) {
    requireValue(hasText(type.name) && type.name === type.name.trim() && !typeNames.has(typeNameKey(type.name)), "链接类型名称为空或重复。");
    typeNames.add(typeNameKey(type.name));
  }
  const linkKeys = new Set();
  for (const link of graph.links) {
    const from = indexes.entries.get(link.fromId), to = indexes.entries.get(link.toId);
    requireValue(from && to && indexes.types.has(link.typeId), "链接端点或类型不存在。");
    requireValue(from.groupId !== to.groupId, "第一版不支持同词群内部链接。");
    const key = linkKey(link);
    requireValue(!linkKeys.has(key), "同一对具体词条的同类型链接已存在。");
    linkKeys.add(key);
  }
  return graph;
}

function updateStarMap(graph, update) {
  validateStarMap(graph);
  const next = structuredClone(graph);
  update(next);
  return validateStarMap(next);
}
function requireItem(graph, collection, id) {
  const item = graph[collection].find(value => value.id === id);
  requireValue(item, `星图 ${collection} 中找不到该编号。`);
  return item;
}
function putEntry(graph, value) {
  requireValue(isObject(value) && typeof value.source === "string" && Object.hasOwn(LIBRARIES, value.source), "请选择具有明确词库来源的具体词条。");
  const snapshot = snapshotFor(value), key = starWordKey(snapshot.word);
  const groupId = groupIdFor(key), id = entryIdFor(value.source, key);
  if (!graph.groups.some(group => group.id === groupId)) graph.groups.push({ id: groupId, key, word: snapshot.word });
  const existing = graph.entries.find(entry => entry.id === id);
  if (existing) existing.snapshot = snapshot;
  else graph.entries.push({ id, groupId, source: value.source, key, snapshot });
  return id;
}

function addStarType(graph, name, id = newId("type")) {
  requireValue(hasText(name) && hasText(id), "链接类型名称和编号不能为空。");
  return updateStarMap(graph, next => {
    requireValue(!next.types.some(type => type.id === id), "链接类型编号已存在。");
    next.types.push({ id, name: name.trim() });
  });
}
function renameStarType(graph, typeId, name) {
  requireValue(hasText(name), "链接类型名称不能为空。");
  return updateStarMap(graph, next => { requireItem(next, "types", typeId).name = name.trim(); });
}
function addStarLink(graph, from, to, typeId, id = newId("link")) {
  requireValue(hasText(id), "链接编号不能为空。");
  return updateStarMap(graph, next => {
    requireItem(next, "types", typeId);
    requireValue(!next.links.some(link => link.id === id), "链接编号已存在。");
    const endpoints = [putEntry(next, from), putEntry(next, to)].sort();
    next.links.push({ id, fromId: endpoints[0], toId: endpoints[1], typeId });
  });
}
function changeStarLinkType(graph, linkId, typeId) {
  return updateStarMap(graph, next => {
    requireItem(next, "types", typeId);
    requireItem(next, "links", linkId).typeId = typeId;
  });
}
function deleteStarLink(graph, linkId) {
  return updateStarMap(graph, next => {
    requireItem(next, "links", linkId);
    next.links = next.links.filter(link => link.id !== linkId);
  });
}
function removeIsolatedStarGroup(graph, groupId) {
  return updateStarMap(graph, next => {
    requireItem(next, "groups", groupId);
    const entryIds = new Set(next.entries.filter(entry => entry.groupId === groupId).map(entry => entry.id));
    requireValue(!next.links.some(link => entryIds.has(link.fromId) || entryIds.has(link.toId)), "该词群仍有实际链接，不能移除。");
    next.groups = next.groups.filter(group => group.id !== groupId);
    next.entries = next.entries.filter(entry => entry.groupId !== groupId);
  });
}

// Call explicitly from a private-word edit; dictionary refresh cannot infer a rename.
// Old snapshots/groups remain available for history and explicit isolated removal.
function previewPrivateStarRename(graph, oldWord, replacement) {
  validateStarMap(graph);
  requireValue(isObject(replacement) && (replacement.source === undefined || replacement.source === "private"), "只能迁移自建词条。");
  const snapshot = snapshotFor(replacement);
  const fromEntryId = entryIdFor("private", starWordKey(oldWord));
  const toEntryId = entryIdFor("private", starWordKey(snapshot.word));
  const next = structuredClone(graph);
  const affectedLinkIds = next.links.filter(link => link.fromId === fromEntryId || link.toId === fromEntryId).map(link => link.id);
  const conflicts = [];
  if (next.entries.some(entry => entry.id === fromEntryId)) {
    putEntry(next, { ...snapshot, source: "private" });
    for (const link of next.links) {
      const endpoints = [link.fromId, link.toId].map(id => id === fromEntryId ? toEntryId : id).sort();
      [link.fromId, link.toId] = endpoints;
    }
    const entries = new Map(next.entries.map(entry => [entry.id, entry]));
    const matchingLinks = new Map();
    for (const link of next.links) {
      const from = entries.get(link.fromId), to = entries.get(link.toId);
      if (from.groupId === to.groupId) conflicts.push({ kind: "same-group", linkIds: [link.id], groupId: from.groupId });
      const key = linkKey(link);
      if (!matchingLinks.has(key)) matchingLinks.set(key, []);
      matchingLinks.get(key).push(link.id);
    }
    for (const linkIds of matchingLinks.values()) {
      if (linkIds.length > 1) conflicts.push({ kind: "duplicate", linkIds });
    }
  }
  if (!conflicts.length) validateStarMap(next);
  // Never hand an invalid candidate to the persistence layer as a saveable graph.
  return { fromEntryId, toEntryId, affectedLinkIds, conflicts, nextGraph: conflicts.length ? null : next };
}
function renamePrivateStarEntry(graph, oldWord, replacement) {
  const preview = previewPrivateStarRename(graph, oldWord, replacement);
  if (preview.conflicts.length) {
    const error = new Error("迁移会产生重复链接或同词群内部链接，请先处理冲突再保存新拼写。");
    error.code = "STAR_RENAME_CONFLICT";
    error.conflicts = preview.conflicts;
    throw error;
  }
  return preview.nextGraph;
}
// Explicit reconciliation: loaded same-spelling members join existing groups only.
// Missing/failed libraries never cause historical entries or links to be removed.
function refreshStarMapMembers(graph, data, statuses) {
  requireValue(isObject(data) && isObject(statuses), "词库数据或加载状态无效。");
  return updateStarMap(graph, next => {
    const keys = new Set(next.groups.map(group => group.key));
    for (const source of Object.keys(LIBRARIES)) {
      if (statuses[source] !== "loaded" || !Array.isArray(data[source])) continue;
      for (const entry of data[source]) {
        if (isObject(entry) && hasText(entry.word) && keys.has(starWordKey(entry.word))) putEntry(next, { ...entry, source });
      }
    }
  });
}
function resolveStarEntry(graph, entryId, data, statuses) {
  validateStarMap(graph);
  requireValue(isObject(data) && isObject(statuses), "词库数据或加载状态无效。");
  const entry = requireItem(graph, "entries", entryId);
  const source = entry.source;
  if (statuses[source] === "failed") return { status: "unavailable", snapshot: structuredClone(entry.snapshot) };
  if (statuses[source] !== "loaded" || !Array.isArray(data[source])) return { status: "pending", snapshot: structuredClone(entry.snapshot) };
  const current = data[source].find(value => isObject(value) && hasText(value.word) && starWordKey(value.word) === entry.key);
  return current ? { status: "available", snapshot: snapshotFor(current) } : { status: "missing", snapshot: structuredClone(entry.snapshot) };
}

function projectStarMap(graph, visibleTypeIds = null) {
  validateStarMap(graph);
  requireValue(visibleTypeIds === null || Array.isArray(visibleTypeIds), "链接筛选必须是类型编号列表。");
  const visible = new Set(visibleTypeIds ?? graph.types.map(type => type.id));
  requireValue([...visible].every(id => graph.types.some(type => type.id === id)), "链接筛选包含不存在的类型。");
  const entries = new Map(graph.entries.map(entry => [entry.id, entry]));
  const connectedGroups = new Set();
  graph.links.forEach(link => {
    connectedGroups.add(entries.get(link.fromId).groupId);
    connectedGroups.add(entries.get(link.toId).groupId);
  });
  const links = graph.links.filter(link => visible.has(link.typeId));
  const lines = new Map();
  for (const link of links) {
    const groupIds = [entries.get(link.fromId).groupId, entries.get(link.toId).groupId].sort();
    const id = pairKey(...groupIds);
    if (!lines.has(id)) lines.set(id, { id, groupIds, linkIds: [], typeIds: [], count: 0 });
    const line = lines.get(id);
    line.linkIds.push(link.id);
    if (!line.typeIds.includes(link.typeId)) line.typeIds.push(link.typeId);
    line.count++;
  }
  return structuredClone({
    groups: graph.groups.map(group => ({ ...group, isolated: !connectedGroups.has(group.id), members: graph.entries.filter(entry => entry.groupId === group.id) })),
    links,
    lines: [...lines.values()]
  });
}

export {
  STAR_MAP_FORMAT, STAR_MAP_VERSION, DEFAULT_STAR_TYPES, starWordKey,
  createStarMap, validateStarMap, addStarType, renameStarType, addStarLink,
  changeStarLinkType, deleteStarLink, removeIsolatedStarGroup,
  previewPrivateStarRename, renamePrivateStarEntry, refreshStarMapMembers, resolveStarEntry, projectStarMap
};
