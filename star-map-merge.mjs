import { createStarMap, validateStarMap } from "./star-map.mjs";
import { inspectStarBackup, canonical, graphChanges, validateStarBackup } from "./star-map-store.mjs";
import { LIBRARIES } from "./vocabulary.mjs";
const collections = ["groups", "entries", "types", "links"];
const same = (a, b) => canonical(a ?? null) === canonical(b ?? null);
const index = rows => new Map(rows.map(row => [row.id, row]));
const choiceKey = (...parts) => JSON.stringify(parts);
function ancestors(head, revisions) {
  const found = new Set(), pending = [head];
  while (pending.length) { const id = pending.pop(); if (found.has(id)) continue; found.add(id); pending.push(...revisions.get(id).parents); }
  return found;
}
function commonHistory(local, incoming) {
  const left = inspectStarBackup(local), right = inspectStarBackup(incoming), revisions = new Map(left.revisions);
  for (const [id, revision] of right.revisions) {
    if (revisions.has(id) && !same(revisions.get(id), revision)) throw new Error("相同历史编号的正文不同，不能合并或猜测共同历史。");
    revisions.set(id, revision);
  }
  if (local.record.graphId !== incoming.record.graphId) return { revisions, baseId: null, reason: "两份星图没有同一个共同起点。" };
  const a = ancestors(local.record.headRevisionId, revisions), b = ancestors(incoming.record.headRevisionId, revisions);
  const shared = [...a].filter(id => b.has(id));
  const older = new Set();
  for (const id of shared) for (const parent of revisions.get(id).parents) for (const olderId of ancestors(parent, revisions)) older.add(olderId);
  const bases = shared.filter(id => !older.has(id));
  if (bases.length !== 1) return { revisions, baseId: null, reason: "没有唯一可验证的共同版本，不能自动传播删除。" };
  const baseId = bases[0];
  return { revisions, baseId, base: left.graphs.get(baseId) || right.graphs.get(baseId), reason: "已找到可验证的共同版本。" };
}
function makeStarMergeContext(local, incoming) {
  const current = validateStarBackup(local), remote = incoming ? validateStarBackup(incoming) : null;
  return { local: current, incoming: remote, ...(remote ? commonHistory(current, remote) : { baseId: null, reason: "旧学习备份不含星图，本机星图会保留。", revisions: new Map(current.history.map(row => [row.id, row])) }) };
}
function planStarMerge(context, choices = {}, mode = "") {
  const left = context.local.record.graph, right = context.incoming?.record.graph;
  const conflicts = [], warnings = [];
  const choose = (id, title, options, detail = "") => {
    const selected = Object.hasOwn(choices, id) && options.some(option => option.value === choices[id]) ? choices[id] : null;
    conflicts.push({ id, title, options, detail, selected }); return selected;
  };
  if (!right) return { graph: structuredClone(left), conflicts, warnings, ready: true };
  if (!context.baseId && !["local", "incoming", "additive"].includes(mode)) return { graph: null, conflicts, warnings, ready: false, needsMode: true };
  if (!context.baseId && ["local", "incoming"].includes(mode)) return { graph: structuredClone(mode === "local" ? left : right), conflicts, warnings, ready: true };
  const base = context.base || createStarMap(), maps = {};
  for (const name of collections) maps[name] = { a: index(left[name]), b: index(right[name]), base: index(base[name]), merged: new Map() };
  const lockedGroups = new Map();
  const groupRegion = (graph, groupId) => {
    const entries = graph.entries.filter(entry => entry.groupId === groupId), ids = new Set(entries.map(entry => entry.id));
    return { group: graph.groups.find(group => group.id === groupId) || null, entries, links: graph.links.filter(link => ids.has(link.fromId) || ids.has(link.toId)) };
  };
  if (context.baseId) for (const group of base.groups) {
    const a = maps.groups.a.has(group.id), b = maps.groups.b.has(group.id);
    if (a === b) continue;
    const kept = a ? left : right;
    if (!same(groupRegion(base, group.id), groupRegion(kept, group.id))) {
      const side = choose(choiceKey("group-region", group.id), `移除词群与关联变化冲突：${group.word}`, [
        { value: "local", label: a ? "保留本机词群与关联修改" : "按本机移除，放弃文件中受影响的关联" },
        { value: "incoming", label: b ? "保留文件词群与关联修改" : "按文件移除，放弃本机受影响的关联" }
      ], "选择移除会明确放弃该词群的关联链接和成员；不会静默丢弃任一方修改。");
      lockedGroups.set(group.id, side || "local");
    }
  }
  for (const name of collections) {
    const { a, b, base: baseline, merged } = maps[name];
    for (const id of new Set([...baseline.keys(), ...a.keys(), ...b.keys()])) {
      const l = a.get(id) ?? null, r = b.get(id) ?? null, old = baseline.get(id) ?? null;
      let value;
      if (!context.baseId) {
        value = l || r;
        if (l && r && !same(l, r)) warnings.push(`${({ groups: "词群", entries: "词条", types: "类型", links: "链接" })[name]}“${describe(l, left)}”：只追加模式保留已有本机对象。`);
      } else if (same(l, r)) value = l;
      else if (same(l, old)) value = r;
      else if (same(r, old)) value = l;
      else {
        // A group-region decision controls all affected members and links together.
        let controlling = name === "groups" ? id : name === "entries" ? (l || r || old).groupId : null;
        if (name === "links") {
          const related = [l, r, old].filter(Boolean).flatMap(link => [link.fromId, link.toId]).map(entryId => maps.entries.a.get(entryId) || maps.entries.b.get(entryId) || maps.entries.base.get(entryId)).filter(Boolean);
          controlling = related.find(entry => lockedGroups.has(entry.groupId))?.groupId;
        }
        const side = lockedGroups.has(controlling) ? lockedGroups.get(controlling) : choose(choiceKey("entity", name, id), `${name === "types" ? "类型" : name === "links" ? "链接" : name === "entries" ? "词条" : "词群"}的并发修改：${name === "links" ? describe(l || r || old, l ? left : r ? right : base) : (l || r || old).name || (l || r || old).word || (l || r || old).snapshot?.word || id}`, [
          { value: "local", label: l ? "采用本机修改" : "采用本机删除" }, { value: "incoming", label: r ? "采用文件修改" : "采用文件删除" }
        ], `本机：${describe(l, left)}\n文件：${describe(r, right)}`);
        value = side === "incoming" ? r : l;
      }
      if (value) merged.set(id, structuredClone(value));
    }
  }
  for (const [groupId, side] of lockedGroups) {
    const source = side === "incoming" ? right : left, region = groupRegion(source, groupId);
    if (region.group) {
      maps.groups.merged.set(groupId, structuredClone(region.group));
      for (const entry of region.entries) maps.entries.merged.set(entry.id, structuredClone(entry));
      for (const link of region.links) maps.links.merged.set(link.id, structuredClone(link));
    } else {
      maps.groups.merged.delete(groupId);
      const ids = new Set([...maps.entries.a.values(), ...maps.entries.b.values(), ...maps.entries.base.values()].filter(entry => entry.groupId === groupId).map(entry => entry.id));
      for (const id of ids) maps.entries.merged.delete(id);
      for (const [id, link] of maps.links.merged) if (ids.has(link.fromId) || ids.has(link.toId)) maps.links.merged.delete(id);
    }
  }
  // Resolve dangling dependencies only through an explicit retain-or-discard decision.
  for (const [id, link] of maps.links.merged) {
    const dependencies = [link.fromId, link.toId].map(entryId => maps.entries.merged.get(entryId));
    const missing = dependencies.some(entry => !entry || !maps.groups.merged.has(entry.groupId)) || !maps.types.merged.has(link.typeId);
    if (!missing) continue;
    const decision = choose(choiceKey("dependency", id), `关联对象已被移除：${describe(link, left.links.some(row => row.id === id) ? left : right)}`, [
      { value: "keep", label: "保留此链接，恢复所需词群、成员和类型" }, { value: "drop", label: "放弃此链接，保留移除结果" }
    ]);
    if (decision !== "keep") { maps.links.merged.delete(id); continue; }
    for (const entryId of [link.fromId, link.toId]) {
      const entry = maps.entries.merged.get(entryId) || maps.entries.a.get(entryId) || maps.entries.b.get(entryId);
      maps.entries.merged.set(entryId, structuredClone(entry));
      if (!maps.groups.merged.has(entry.groupId)) maps.groups.merged.set(entry.groupId, structuredClone(maps.groups.a.get(entry.groupId) || maps.groups.b.get(entry.groupId)));
    }
    if (!maps.types.merged.has(link.typeId)) maps.types.merged.set(link.typeId, structuredClone(maps.types.a.get(link.typeId) || maps.types.b.get(link.typeId)));
  }
  for (const [id, entry] of maps.entries.merged) if (!maps.groups.merged.has(entry.groupId)) maps.entries.merged.delete(id);
  for (const [id, group] of maps.groups.merged) if (![...maps.entries.merged.values()].some(entry => entry.groupId === id)) {
    const decision = choose(choiceKey("empty-group", id), `词群没有保留的成员：${group.word}`, [{ value: "keep", label: "保留词群及历史成员" }, { value: "drop", label: "移除这个词群" }]);
    if (decision === "keep") for (const entry of [...maps.entries.a.values(), ...maps.entries.b.values()].filter(entry => entry.groupId === id)) maps.entries.merged.set(entry.id, structuredClone(entry));
    else maps.groups.merged.delete(id);
  }
  const names = new Map();
  for (const type of maps.types.merged.values()) {
    const key = type.name.trim().replace(/[A-Z]/g, letter => letter.toLowerCase());
    if (!names.has(key)) names.set(key, []); names.get(key).push(type);
  }
  for (const types of names.values()) if (types.length > 1) {
    const sorted = types.sort((a, b) => a.id.localeCompare(b.id));
    const picked = choose(choiceKey("type-name", ...sorted.map(type => type.id)), `不同编号的类型同名：${sorted[0].name}`, sorted.map(type => ({ value: type.id, label: `统一使用${maps.types.a.has(type.id) ? "本机" : "文件"}的“${type.name}”类型（保留其身份）` })), "明确选择后，所有同名类型的链接将引用所选类型编号。");
    const winner = picked || sorted[0].id;
    for (const type of sorted) if (type.id !== winner) {
      maps.types.merged.delete(type.id);
      for (const link of maps.links.merged.values()) if (link.typeId === type.id) link.typeId = winner;
    }
  }
  const pairs = new Map();
  for (const link of maps.links.merged.values()) {
    const key = canonical([[link.fromId, link.toId].sort(), link.typeId]);
    if (!pairs.has(key)) pairs.set(key, []); pairs.get(key).push(link);
  }
  for (const links of pairs.values()) if (links.length > 1) {
    const sorted = links.sort((a, b) => a.id.localeCompare(b.id));
    const picked = choose(choiceKey("duplicate-link", ...sorted.map(link => link.id)), "多个编号对应同一对端点与类型", sorted.map(link => ({ value: link.id, label: `保留${maps.links.a.has(link.id) ? "本机" : "文件"}链接：${describe(link, maps.links.a.has(link.id) ? left : right)}` })), "只保留明确选中的链接身份，其他重复编号写入删除记录。");
    for (const link of sorted) if (link.id !== (picked || sorted[0].id)) maps.links.merged.delete(link.id);
  }
  const graph = { ...createStarMap(), ...Object.fromEntries(collections.map(name => [name, [...maps[name].merged.values()]])) };
  let error = ""; try { validateStarMap(graph); } catch (failure) { error = failure.message; }
  return { graph, conflicts, warnings, error, ready: !error && conflicts.every(conflict => conflict.selected) };
}
function describe(value, graph) {
  if (!value) return "已删除";
  if (value.typeId) {
    const endpoint = id => { const entry = graph.entries.find(row => row.id === id); return entry ? `${entry.snapshot.word}（${LIBRARIES[entry.source].label}）` : "缺失端点"; };
    return `${endpoint(value.fromId)} ↔ ${endpoint(value.toId)} · ${graph.types.find(type => type.id === value.typeId)?.name || "缺失类型"}`;
  }
  if (value.snapshot) return `${value.source} ${value.snapshot.word}：${value.snapshot.translations.map(item => item.translation).join("；")}`;
  return value.name || value.word || value.id;
}
function completeStarMerge(context, graph, mode, privateWords) {
  validateStarMap(graph);
  if (!context.incoming) return null;
  if (!context.baseId && ["local", "incoming"].includes(mode)) return structuredClone(mode === "local" ? context.local : context.incoming);
  const local = context.local, incoming = context.incoming;
  const graphId = local.record.graphId;
  const history = context.baseId ? [...context.revisions.values()] : [...local.history];
  const id = crypto.randomUUID();
  history.push({ id, graphId, parents: [...new Set(context.baseId ? [local.record.headRevisionId, incoming.record.headRevisionId] : [local.record.headRevisionId])], createdAt: Date.now(), changes: graphChanges(local.record.graph, graph), details: { kind: context.baseId ? "merge" : "additive-import", privateWordsAfter: structuredClone(privateWords), incomingHead: incoming.record.headRevisionId } });
  return validateStarBackup({ format: "elp-star-map-backup", version: 2, record: { ...local.record, headRevisionId: id, graph }, history });
}
export { makeStarMergeContext, planStarMerge, completeStarMerge, ancestors, same };
