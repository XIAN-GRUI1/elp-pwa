import { stableUniverseLayout } from "./star-universe-layout.mjs";
import { LIBRARIES } from "./vocabulary.mjs";
import { addStarLink, addStarType, renameStarType, changeStarLinkType, deleteStarLink, removeIsolatedStarGroup, projectStarMap, refreshStarMapMembers, resolveStarEntry, starWordKey } from "./star-map.mjs";
import { openStarMapStore, graphChanges, replayChanges } from "./star-map-store.mjs";
import { stableStarLayout, starPosition } from "./star-network-layout.mjs";
import { createStarVocabulary } from "./star-vocabulary.mjs";

const $ = id => document.getElementById(id), NS = "http://www.w3.org/2000/svg";
for (const [id, name, label] of [["sidebar-toggle", "sidebar", "关系筛选"], ["inspector-toggle", "inspector", "关系详情"], ["header-toggle", "header", "导航"]]) {
  $(id).addEventListener("click", () => {
    const open = document.body.classList.toggle(`${name}-open`);
    $(id).setAttribute("aria-expanded", String(open));
    $(id).setAttribute("aria-label", `${open ? "关闭" : "打开"}${label}`);
    if (open && name !== "header") {
      const other = name === "sidebar" ? "inspector" : "sidebar";
      if (document.body.classList.contains(`${other}-open`)) $(`${other}-toggle`).click();
    }
  });
}
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || linkDialog.open) return;
  for (const name of ["sidebar", "inspector", "header"]) if (document.body.classList.contains(`${name}-open`)) $(`${name}-toggle`).click();
  document.querySelector(".stage-menu").open = false;
});
window.addEventListener("storage", event => {
  if (event.key !== "elp-theme-v1") return;
  const isNight = event.newValue === "night";
  document.documentElement.dataset.theme = isNight ? "night" : "day";
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) schemeMeta.content = isNight ? "dark" : "light";
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.content = isNight ? "#18221e" : "#102a35";
});
const colors = ["#8ed9bd", "#e5ba82", "#90bbec", "#d9a2cf", "#c1cf89", "#9bced3"];
let store, record, positions = {}, universeLayout = null, camera = { x: 0, y: 0, scale: 1 }, viewReady = false;
let visibleTypes = new Set(), knownTypes = new Set(), selected = new Set(), expanded = new Set(), activePair = null, activeEntry = null;
let undoStack = [], busy = false, saveTimer = null, saveChain = Promise.resolve(), editingHead = null, endpointChoices = { from: null, to: null };
let viewMode = "flat", universe = null, universePromise = null, viewEpoch = 0;
const initialParams = new URLSearchParams(location.search);
const requestedView = initialParams.get("view") === "flat" ? "flat" : "3d";
let requestedGroup = initialParams.get("group") || "";
let width = 700, height = 650, pointers = new Map(), gesture = null, moved = false, suppressClick = false, lastTap = null, lastTouchAt = -Infinity;
const svg = $("star-network"), world = $("network-world"), linkDialog = $("network-link-dialog");
const vocabulary = createStarVocabulary(vocabularyChanged);
const message = value => { $("network-status").textContent = value; };
const text = (tag, value, className = "") => { const node = document.createElement(tag); node.textContent = value; if (className) node.className = className; return node; };
const svgNode = (name, attributes = {}, value = null) => {
  const node = document.createElementNS(NS, name);
  for (const [key, item] of Object.entries(attributes)) node.setAttribute(key, String(item));
  if (value !== null) node.textContent = value;
  return node;
};
const button = (label, action, className = "") => {
  const node = text("button", label, className); node.type = "button"; node.addEventListener("click", action); return node;
};
const colorFor = id => colors[Math.max(0, record.graph.types.findIndex(type => type.id === id)) % colors.length];
const short = (value, count = 25) => [...value].length > count ? [...value].slice(0, count).join("") + "…" : value;
const pairFor = (from, to) => JSON.stringify([from, to].sort());
function writeGuard() {
  if (!navigator.locks?.request) throw new Error("此浏览器缺少跨页面写锁，请使用新版 Edge 或 Chrome。");
  if (localStorage.getItem("elp-star-private-journal-v1") || localStorage.getItem("elp-restore-journal-v1")) throw new Error("上次数据保存尚未恢复，请返回学习页完成恢复后再编辑星网。");
}
function withWriteLock(action) { return navigator.locks?.request ? navigator.locks.request("elp-data-write", action) : Promise.reject(new Error("浏览器不支持安全保存。")); }
function updateTypes(nextGraph) {
  const all = knownTypes.size === visibleTypes.size && [...knownTypes].every(id => visibleTypes.has(id));
  const next = new Set(nextGraph.types.map(type => type.id));
  for (const id of next) if (!knownTypes.has(id) && all) visibleTypes.add(id);
  visibleTypes = new Set([...visibleTypes].filter(id => next.has(id))); knownTypes = next;
}
async function reload({ fit = false } = {}) {
  if (busy || linkDialog.open) { message("请先结束当前编辑，再刷新星图。"); return; }
  try {
    const next = await store.read();
    const graphChanged = record && record.graphId !== next.graphId;
    if (!record || graphChanged) {
      const saved = await store.readView(next.graphId);
      positions = saved?.positions || {};
      universeLayout = await store.readUniverseView(next.graphId);
      if (saved?.camera && [saved.camera.x, saved.camera.y, saved.camera.scale].every(Number.isFinite) && saved.camera.scale >= .16 && saved.camera.scale <= 3) camera = saved.camera;
      else fit = true;
      undoStack = []; selected.clear(); expanded.clear(); activeEntry = null; activePair = null;
    }
    updateTypes(next.graph); record = next;
    positions = stableStarLayout(record.graph, positions);
    selected = new Set([...selected].filter(id => record.graph.groups.some(group => group.id === id)));
    if (requestedGroup) {
      if (record.graph.groups.some(group => group.id === requestedGroup)) {
        selected.add(requestedGroup);
        fit = false;
      }
      requestedGroup = "";
    }
    render();
    if (viewMode === "flat" && selected.size === 1 && !fit) focusGroup([...selected][0]);
    else if (fit) fitAll();
    viewReady = true; queueViewSave();
    message(record.graph.groups.length ? (viewMode === "3d" ? "拖动旋转星图；选中词群会聚焦，按加号展开来源。" : "拖动探索星网，点击词群或关系线查看详情。") : "还没有词群。可以在这里建立链接，或返回学习时建立。");
    if (localStorage.getItem("elp-star-private-journal-v1") || localStorage.getItem("elp-restore-journal-v1")) message("检测到未完成的保存。可查看历史快照，请先返回学习页恢复后再编辑。");
  } catch (error) { message(error.message || "星图无法打开，原数据保留。"); }
}
function queueViewSave() {
  if (!viewReady || !record) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const graphId = record.graphId, saved = { version: 1, positions: structuredClone(positions), camera: { ...camera } };
    const savedUniverse = structuredClone(universeLayout);
    saveChain = saveChain.catch(() => {}).then(async () => { await store.saveView(graphId, saved); if (savedUniverse) { const persisted = await store.saveUniverseView(graphId, savedUniverse); if (record?.graphId === graphId && universeLayout?.signature === persisted.signature) { universeLayout = persisted; if (viewMode === "3d") universe?.setData(universeState()); } } }).catch(error => message(`关系已保留，布局未保存：${error.message}`));
  }, 180);
}
function setBusy(value) {
  busy = value;
  $("create-network-link").disabled = value || !record;
  $("undo-network").disabled = value || !undoStack.length;
  $("refresh-network").disabled = value;
  document.querySelector(".network-sidebar").inert = value;
  document.querySelector(".network-inspector").inert = value;
}
async function mutate(update, description, { expectedHead = record?.headRevisionId, undo = true } = {}) {
  if (busy) return false;
  setBusy(true);
  try {
    const before = record.graph;
    const next = await withWriteLock(() => {
      writeGuard(); return store.commit(expectedHead, update, { details: { kind: "network", description } });
    });
    if (undo) {
      const changes = graphChanges(before, next.graph).map(change => ({ ...change, before: change.after, after: change.before }));
      if (changes.length) undoStack.push({ changes, graphId: record.graphId, description });
      if (undoStack.length > 30) undoStack.shift();
    }
    updateTypes(next.graph); record = next; positions = stableStarLayout(record.graph, positions);
    selected = new Set([...selected].filter(id => record.graph.groups.some(group => group.id === id)));
    if (activeEntry && !record.graph.entries.some(entry => entry.id === activeEntry)) activeEntry = null;
    render(); queueViewSave(); message(`${description}已保存。`); return true;
  } catch (error) { message(error.message || "操作失败，原数据保留。"); return false; }
  finally { setBusy(false); }
}
async function undoLast() {
  const operation = undoStack.at(-1); if (!operation) return;
  if (operation.graphId !== record.graphId) { message("当前星图已替换，不能撤销另一张图的操作。"); return; }
  try {
    const latest = await store.read();
    if (latest.graphId !== operation.graphId) throw new Error("星图已被替换，请刷新后查看。");
    const nextGraph = replayChanges(latest.graph, operation.changes);
    record = latest;
    if (await mutate(() => nextGraph, `撤销“${operation.description}”`, { undo: false })) { undoStack.pop(); $("undo-network").disabled = !undoStack.length; }
  } catch (error) { message(`不能撤销：相关数据已经变化或恢复会产生冲突。${error.message}`); }
}
function render() {
  if (!record) return;
  universeLayout = stableUniverseLayout(record.graph, universeLayout);
  const view = projectStarMap(record.graph, [...visibleTypes]);
  $("group-count").textContent = view.groups.length;
  $("link-count").textContent = record.graph.links.length;
  $("visible-count").textContent = view.links.length;
  $("canvas-caption").textContent = visibleTypes.size === record.graph.types.length ? "全部关系" : `${visibleTypes.size} 种关系 · 词群始终保留`;
  $("network-empty").hidden = view.groups.length > 0;
  $("create-network-link").disabled = busy;
  $("undo-network").disabled = busy || !undoStack.length;
  renderFilters(); renderGroupList(view); renderCanvas(view); renderInspector(view);
  if (viewMode === "3d") universe?.setData(universeState(view));
}
function renderFilters() {
  const list = $("type-filters"); list.replaceChildren();
  for (const type of record.graph.types) {
    const label = text("label", "", "type-option"), input = document.createElement("input");
    input.type = "checkbox"; input.dataset.typeId = type.id; input.checked = visibleTypes.has(type.id);
    input.addEventListener("change", () => { input.checked ? visibleTypes.add(type.id) : visibleTypes.delete(type.id); render(); });
    const dot = text("span", "", "type-dot"); dot.style.background = colorFor(type.id);
    label.append(input, dot, text("span", type.name), text("span", String(record.graph.links.filter(link => link.typeId === type.id).length))); list.append(label);
  }
  const manager = $("type-manager-list"); manager.replaceChildren();
  for (const type of record.graph.types) {
    const form = document.createElement("form"); form.className = "inline-form";
    const input = document.createElement("input"); input.value = type.name; input.required = true; input.maxLength = 100; input.setAttribute("aria-label", `重命名类型 ${type.name}`); input.dataset.renameType = type.id;
    const submit = text("button", "改名"); submit.type = "submit"; form.append(input, submit);
    form.addEventListener("submit", async event => { event.preventDefault(); await mutate(graph => renameStarType(graph, type.id, input.value), "类型改名"); }); manager.append(form);
  }
}
function renderGroupList(view) {
  const query = $("group-search").value.trim().toLowerCase(), isolatedOnly = $("only-isolated").checked;
  const list = $("group-list"); list.replaceChildren();
  for (const group of view.groups.filter(group => (!query || group.word.toLowerCase().includes(query)) && (!isolatedOnly || group.isolated))) {
    const row = button("", () => { selectGroup(group.id); if (viewMode === "flat") focusGroup(group.id); }, "group-row");
    row.dataset.groupId = group.id; row.setAttribute("aria-pressed", String(selected.has(group.id)));
    row.append(text("span", group.word), text("small", group.isolated ? "孤立群" : `${group.members.length} 个来源`)); list.append(row);
  }
  if (!list.childElementCount) list.append(text("p", "没有匹配的词群", "help"));
}
function selectGroup(id) {
  selected.has(id) ? selected.delete(id) : selected.add(id);
  activePair = null; activeEntry = null;
  if (viewMode === "flat" && selected.has(id)) { camera.scale = Math.max(.85, camera.scale); focusGroup(id); }
  render();
}
function nodePoint(groupId) { return starPosition(positions[groupId]); }
function endpointPoint(entry, otherGroupId) {
  const point = nodePoint(entry.groupId), other = nodePoint(otherGroupId);
  const side = other.x < point.x ? -1 : 1, x = point.x + (side > 0 ? 280 : 0);
  if (!expanded.has(entry.groupId)) return { x, y: point.y + 43, side };
  const members = record.graph.entries.filter(item => item.groupId === entry.groupId), index = members.findIndex(item => item.id === entry.id);
  return { x, y: point.y + 94 + index * 30, side };
}
function renderCanvas(view) {
  const nodes = $("network-nodes"), lines = $("network-lines"); nodes.replaceChildren(); lines.replaceChildren();
  const entries = new Map(record.graph.entries.map(entry => [entry.id, entry]));
  const edge = (from, to, ids, pair, typeId) => {
    const group = svgNode("g", { class: `network-edge${activePair === pair ? " active" : ""}`, tabindex: 0, role: "button", "aria-label": `${ids.length} 条可见具体关系`, "data-link-ids": JSON.stringify(ids) });
    const d = `M ${from.x} ${from.y} C ${from.x + (from.side || 1) * 70} ${from.y}, ${to.x + (to.side || -1) * 70} ${to.y}, ${to.x} ${to.y}`;
    group.append(svgNode("path", { d, class: "edge-visible", stroke: colorFor(typeId) }), svgNode("path", { d, class: "edge-hit" }));
    group.append(svgNode("title", {}, `${ids.length} 条关系，点击查看具体来源与类型`));
    if (ids.length > 1) group.append(svgNode("text", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - 8, class: "edge-count", "text-anchor": "middle" }, String(ids.length)));
    activate(group, () => { activePair = pair; activeEntry = null; render(); focusDetails(); }); lines.append(group);
  };
  for (const line of view.lines) {
    const pair = pairFor(...line.groupIds);
    if (line.groupIds.every(id => !expanded.has(id))) {
      const [a, b] = line.groupIds.map(id => nodePoint(id));
      const aSide = b.x < a.x ? -1 : 1, bSide = a.x < b.x ? -1 : 1;
      edge({ x: a.x + (aSide > 0 ? 280 : 0), y: a.y + 43, side: aSide }, { x: b.x + (bSide > 0 ? 280 : 0), y: b.y + 43, side: bSide }, line.linkIds, pair, line.typeIds[0]);
    } else {
      line.linkIds.forEach((id, index) => {
        const link = view.links.find(item => item.id === id), a = endpointPoint(entries.get(link.fromId), entries.get(link.toId).groupId), b = endpointPoint(entries.get(link.toId), entries.get(link.fromId).groupId);
        const offset = (index - (line.linkIds.length - 1) / 2) * 6;
        edge({ ...a, y: a.y + offset }, { ...b, y: b.y + offset }, [id], pair, link.typeId);
      });
    }
  }
  for (const group of view.groups) {
    const point = nodePoint(group.id), isExpanded = expanded.has(group.id), isSelected = selected.has(group.id);
    const node = svgNode("g", { class: `network-node${isSelected ? " selected" : ""}`, transform: `translate(${point.x} ${point.y})`, "data-group-id": group.id });
    const body = svgNode("g", { tabindex: 0, role: "button", "aria-label": `选择词群 ${group.word}`, "aria-pressed": isSelected, "data-node-body": group.id });
    body.append(svgNode("rect", { width: 280, height: isExpanded ? 80 + group.members.length * 30 + 14 : 86, rx: 14, class: "node-card" }));
    body.append(svgNode("circle", { cx: 22, cy: 31, r: isSelected ? 4.5 : 3.5, class: "node-star" }));
    body.append(svgNode("text", { x: 35, y: 36, class: "node-title" }, short(group.word, 23)));
    body.append(svgNode("title", {}, group.word));
    body.append(svgNode("text", { x: 35, y: 58, class: "node-meta" }, group.isolated ? "孤立词群 · 可主动移除" : `${group.members.length} 个词库成员 · ${record.graph.links.filter(link => entries.get(link.fromId).groupId === group.id || entries.get(link.toId).groupId === group.id).length} 条实际关系`));
    activate(body, () => selectGroup(group.id)); node.append(body);
    const toggle = svgNode("g", { tabindex: 0, role: "button", "aria-label": `${isExpanded ? "收起" : "展开"}${group.word}的成员`, "data-toggle-group": group.id });
    toggle.append(svgNode("rect", { x: 240, y: 10, width: 32, height: 30, fill: "transparent" }), svgNode("text", { x: 255, y: 31, class: "node-toggle", "text-anchor": "middle" }, isExpanded ? "−" : "＋"));
    activate(toggle, () => { isExpanded ? expanded.delete(group.id) : expanded.add(group.id); render(); }); node.append(toggle);
    if (isExpanded) group.members.forEach((entry, index) => {
      const row = svgNode("g", { class: "node-member", tabindex: 0, role: "button", "aria-label": `${LIBRARIES[entry.source].label} ${entry.snapshot.word} 详情`, "data-entry-id": entry.id, transform: `translate(12 ${80 + index * 30})` });
      row.append(svgNode("rect", { width: 256, height: 26, rx: 5 }));
      row.append(svgNode("circle", { cx: -12, cy: 14, r: 2.5, fill: "#8daeb5" }), svgNode("circle", { cx: 268, cy: 14, r: 2.5, fill: "#8daeb5" }));
      row.append(svgNode("text", { x: 9, y: 17, class: "member-source" }, LIBRARIES[entry.source].label));
      row.append(svgNode("text", { x: 64, y: 17 }, short(entry.snapshot.translations.map(item => item.translation).join("；") || "暂无释义", 17)));
      activate(row, () => { activeEntry = entry.id; activePair = null; renderInspector(projectStarMap(record.graph, [...visibleTypes])); focusDetails(); }); node.append(row);
    });
    nodes.append(node);
  }
  applyCamera();
}
function activate(node, action) {
  node.addEventListener("click", event => { if (suppressClick) return; event.stopPropagation(); action(); });
  node.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); action(); } });
}
function focusDetails() { if (matchMedia("(max-width:1100px)").matches) document.querySelector(".network-inspector").scrollIntoView({ behavior: "auto", block: "start" }); }
function renderInspector(view) {
  $("selection-count").textContent = selected.size ? `${selected.size} 个已选` : "未选择";
  const list = $("selected-groups"); list.replaceChildren();
  for (const group of view.groups.filter(group => selected.has(group.id))) {
    const card = text("section", "", "inspector-group"); card.dataset.selectedGroup = group.id;
    card.append(text("h3", group.word), text("p", group.isolated ? "真正孤立 · 所有成员均无实际链接" : "存在实际链接，筛选隐藏不改变移除资格", "help"));
    const members = text("div", "", "member-list");
    for (const entry of group.members) {
      const resolved = resolveStarEntry(record.graph, entry.id, vocabulary.data, vocabulary.statuses);
      const label = { available: "当前词库", missing: "词条缺失 · 历史快照", pending: "词库未加载 · 历史快照", unavailable: "词库不可用 · 历史快照" }[resolved.status];
      const row = button("", () => { activeEntry = entry.id; activePair = null; renderInspector(view); }, "member-button"); row.dataset.member = entry.id;
      row.append(text("strong", `${LIBRARIES[entry.source].label} · ${resolved.snapshot.word}`), text("small", label), text("small", resolved.snapshot.translations.map(item => `${item.type} ${item.translation}`.trim()).join("；") || "暂无释义")); members.append(row);
    }
    const actions = text("div", "", "inspector-actions");
    actions.append(button(expanded.has(group.id) ? "收起成员" : "展开成员", () => { expanded.has(group.id) ? expanded.delete(group.id) : expanded.add(group.id); render(); }));
    actions.append(button("以此词群建链", () => openLink(group.id)));
    const remove = button("移除孤立群", async () => {
      if (confirm(`从星网移除孤立词群“${group.word}”？词库和学习记录会保留，可以撤销。`)) await mutate(graph => removeIsolatedStarGroup(graph, group.id), "移除孤立群");
    }, "danger"); remove.disabled = !group.isolated; remove.dataset.removeGroup = group.id; actions.append(remove);
    card.append(members, actions); list.append(card);
  }
  const detail = $("member-detail"); detail.replaceChildren();
  if (activeEntry && record.graph.entries.some(entry => entry.id === activeEntry)) {
    const entry = record.graph.entries.find(entry => entry.id === activeEntry), resolved = resolveStarEntry(record.graph, entry.id, vocabulary.data, vocabulary.statuses);
    const box = text("section", "", "member-detail");
    box.append(text("h3", `${resolved.snapshot.word} · ${LIBRARIES[entry.source].label}`), text("p", resolved.snapshot.translations.map(item => `${item.type} ${item.translation}`.trim()).join("；") || "暂无释义", "help"));
    box.append(text("p", resolved.status === "available" ? "当前词条可用" : "当前词条不可用，显示已保存快照，历史关系保留。", "help"));
    const phonetics = [resolved.snapshot.phonetics.us && `US ${resolved.snapshot.phonetics.us}`, resolved.snapshot.phonetics.uk && `UK ${resolved.snapshot.phonetics.uk}`].filter(Boolean).join(" · ");
    if (phonetics) box.append(text("p", phonetics, "help"));
    box.append(button("从此具体词条建链", () => openLink(entry.groupId, entry.id))); detail.append(box);
  }
  const entries = new Map(record.graph.entries.map(entry => [entry.id, entry]));
  const links = view.links.filter(link => {
    if (activeEntry) return link.fromId === activeEntry || link.toId === activeEntry;
    const from = entries.get(link.fromId), to = entries.get(link.toId);
    if (activePair) return pairFor(from.groupId, to.groupId) === activePair;
    return selected.has(from.groupId) || selected.has(to.groupId);
  });
  $("relation-count").textContent = `${links.length} 条可见`;
  const relations = $("relation-list"); relations.replaceChildren();
  for (const link of links) {
    const card = text("article", "", "relation-card"); card.dataset.linkId = link.id;
    for (const id of [link.fromId, link.toId]) {
      const entry = entries.get(id), row = text("div", "", "relation-endpoint");
      row.append(text("strong", entry.snapshot.word), text("span", ` · ${LIBRARIES[entry.source].label}`)); card.append(row);
    }
    const label = text("label", "这条链接的类型"), select = typeSelect(link.typeId); select.setAttribute("aria-label", "修改这条链接的类型"); label.append(select); card.append(label);
    const actions = text("div", "", "inspector-actions");
    actions.append(button("保存类型", () => mutate(graph => changeStarLinkType(graph, link.id, select.value), "修改链接类型")));
    const remove = button("删除这条链接", async () => {
      if (confirm("只删除这一条具体链接？词群及其他链接会保留，可以撤销。")) await mutate(graph => deleteStarLink(graph, link.id), "删除链接");
    }, "danger"); remove.dataset.deleteLink = link.id; actions.append(remove); card.append(actions); relations.append(card);
  }
  if (!links.length) relations.append(text("p", activeEntry || activePair || selected.size ? "当前关注范围没有可见链接。全不选类型只隐藏线，不代表词群孤立。" : "选择词群、成员或连线后查看。", "help"));
}
function typeSelect(value) {
  const select = document.createElement("select"); select.replaceChildren(...record.graph.types.map(type => new Option(type.name, type.id))); if (value) select.value = value; return select;
}
function vocabularyChanged() {
  if (!record) return;
  const missing = Object.keys(vocabulary.statuses).filter(id => vocabulary.statuses[id] !== "loaded");
  const supplements = Object.keys(vocabulary.supplements).filter(id => vocabulary.supplements[id] !== "loaded");
  $("library-status").textContent = missing.length || supplements.length ? `可用端点仍可建链。待完成词库/索引：${[...new Set([...missing, ...supplements])].map(id => LIBRARIES[id].label).join("、")}` : "全部词库与补充词条已就绪。";
  $("retry-vocabulary").hidden = !missing.length && !supplements.length;
  renderInspector(projectStarMap(record.graph, [...visibleTypes]));
  if (linkDialog.open) { searchEndpoint("from"); searchEndpoint("to"); }
}
async function syncMembers() {
  if (busy || linkDialog.open) return;
  try {
    await withWriteLock(async () => {
      writeGuard(); const current = await store.read();
      const next = refreshStarMapMembers(current.graph, vocabulary.data, vocabulary.statuses);
      if (JSON.stringify(current.graph) !== JSON.stringify(next)) await store.commit(current.headRevisionId, () => next, { details: { kind: "members" } });
    });
    await reload();
  } catch (error) { message(`已保存关系保留。${error.message}`); }
}
function openLink(groupId = null, entryId = null) {
  if (busy || !record) return;
  try { vocabulary.readPrivate(); } catch (error) { message(error.message); return; }
  editingHead = record.headRevisionId; endpointChoices = { from: null, to: null };
  $("from-query").value = groupId ? record.graph.groups.find(group => group.id === groupId)?.word || "" : "";
  $("to-query").value = ""; $("network-custom-name").value = ""; $("network-link-status").textContent = "";
  $("network-link-type").replaceChildren(...record.graph.types.map(type => new Option(type.name, type.id)), new Option("自定义链接类型…", "new"));
  $("network-custom-field").hidden = true;
  if (entryId) endpointChoices.from = { id: entryId, source: record.graph.entries.find(entry => entry.id === entryId).source };
  searchEndpoint("from"); searchEndpoint("to"); linkDialog.showModal(); (groupId ? $("to-query") : $("from-query")).focus();
}
function searchEndpoint(side) {
  const query = $(side + "-query").value.trim(), result = vocabulary.query(query), list = $(side + "-results"); list.replaceChildren();
  const candidates = new Map();
  if (query) {
    const key = starWordKey(query);
    result.matches.filter(entry => starWordKey(entry.word) === key).forEach(entry => candidates.set(`${entry.source}:${key}`, { ...entry, history: false }));
    record.graph.entries.filter(entry => entry.key === key).forEach(entry => {
      const id = `${entry.source}:${key}`;
      if (!candidates.has(id)) candidates.set(id, { ...entry.snapshot, source: entry.source, history: true });
    });
    for (const [id, entry] of candidates) {
      const row = text("label", "", "endpoint-choice"), input = document.createElement("input"); input.type = "radio"; input.name = side; input.value = id;
      const selectedEntry = endpointChoices[side]; input.checked = selectedEntry?.source === entry.source;
      if (input.checked) endpointChoices[side] = entry;
      input.addEventListener("change", () => { endpointChoices[side] = entry; });
      const info = text("span", `${entry.word} · ${LIBRARIES[entry.source].label}${entry.history ? " · 历史快照" : ""}`);
      info.append(text("small", (entry.translations || []).map(item => `${item.type || ""} ${item.translation}`.trim()).join("；") || "暂无释义")); row.append(input, info); list.append(row);
    }
    if (!candidates.size) endpointChoices[side] = null;
  }
  const complete = result.complete && !result.missingSupplements.length;
  $(side + "-status").textContent = !query ? "输入完整拼写，选择具体来源。" : candidates.size ? `${candidates.size} 个具体词条${complete ? "" : " · 查询尚不完整，可选择已知端点"}` : complete ? "全部词库均无此词，可返回学习页添加自建词。" : "查询尚不完整或词库不可用；没有结果不表示不存在。";
}
$("network-link-form").addEventListener("submit", async event => {
  event.preventDefault(); if (busy) return;
  const from = endpointChoices.from, to = endpointChoices.to, chosen = $("network-link-type").value, name = $("network-custom-name").value;
  if (!from || !to) { $("network-link-status").textContent = "请分别选定起点和目标的具体词条。"; return; }
  $("network-link-form").inert = true;
  try {
    const saved = await mutate(graph => {
      if (localStorage.getItem("elp-private-words-v1") !== vocabulary.privateRaw) throw new Error("自建词库已更新，请关闭窗口重新选择具体词条。 ");
      let type = chosen;
      if (type === "new") { type = `type:${crypto.randomUUID()}`; graph = addStarType(graph, name, type); }
      graph = addStarLink(graph, from, to, type);
      return refreshStarMapMembers(graph, vocabulary.data, vocabulary.statuses);
    }, "建立链接", { expectedHead: editingHead });
    if (saved) { linkDialog.close(); if (record.graph.groups.length === 2) fitAll(); }
    else $("network-link-status").textContent = $("network-status").textContent;
  } finally { $("network-link-form").inert = false; }
});
linkDialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
for (const id of ["close-network-link", "cancel-network-link"]) $(id).addEventListener("click", () => { if (!busy) linkDialog.close(); });
for (const side of ["from", "to"]) $(side + "-query").addEventListener("input", () => { endpointChoices[side] = null; searchEndpoint(side); });
$("network-link-type").addEventListener("change", () => { $("network-custom-field").hidden = $("network-link-type").value !== "new"; });

function applyCamera() {
  if (viewMode === "3d") return;
  world.setAttribute("transform", `translate(${camera.x} ${camera.y}) scale(${camera.scale})`); $("zoom-value").textContent = `${Math.round(camera.scale * 100)}%`;
}
function zoomAt(factor, x = width / 2, y = height / 2) {
  const scale = Math.min(3, Math.max(.16, camera.scale * factor)), ratio = scale / camera.scale;
  camera = { x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio, scale }; applyCamera(); queueViewSave();
}
function focusGroup(id) {
  const point = nodePoint(id); camera = { x: width / 2 - (point.x + 140) * camera.scale, y: height / 2 - (point.y + 90) * camera.scale, scale: camera.scale }; applyCamera(); queueViewSave();
}
function fitAll() {
  if (viewMode === "3d" && universe) { selected.clear(); activePair = null; activeEntry = null; render(); universe.fitAll(); return; }
  if (!record?.graph.groups.length) { camera = { x: width / 2 - 140, y: height / 2 - 80, scale: 1 }; applyCamera(); return; }
  const points = record.graph.groups.map(group => nodePoint(group.id));
  const minX = Math.min(...points.map(point => point.x)), maxX = Math.max(...points.map(point => point.x)) + 280;
  const minY = Math.min(...points.map(point => point.y)), maxY = Math.max(...points.map(point => point.y)) + 290;
  const scale = Math.min(1, Math.max(.16, Math.min((width - 60) / (maxX - minX), (height - 150) / (maxY - minY))));
  camera = { x: width / 2 - (minX + maxX) / 2 * scale, y: (height - 60) / 2 - (minY + maxY) / 2 * scale, scale }; applyCamera(); queueViewSave();
}
const localPoint = event => { const rect = svg.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; };
const distance = points => Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
function beginGesture() {
  const points = [...pointers.values()];
  gesture = { camera: { ...camera }, points: structuredClone(points), center: points.length > 1 ? { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 } : points[0], distance: points.length > 1 ? distance(points) : 0 };
}
svg.addEventListener("pointerdown", event => {
  if (event.button !== 0 && event.pointerType !== "touch") return;
  if (!pointers.size) { moved = false; suppressClick = false; }
  pointers.set(event.pointerId, { ...localPoint(event), blank: !event.target.closest(".network-node,.network-edge") });
  // Capture only a blank-canvas gesture. Node taps must retain their native click target.
  if (!event.target.closest(".network-node,.network-edge")) svg.setPointerCapture(event.pointerId);
  beginGesture();
});
svg.addEventListener("pointermove", event => {
  if (!pointers.has(event.pointerId) || !gesture) return;
  pointers.set(event.pointerId, { ...pointers.get(event.pointerId), ...localPoint(event) });
  const points = [...pointers.values()];
  if (points.length > 1) {
    moved = true; const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
    const scale = Math.min(3, Math.max(.16, gesture.camera.scale * distance(points) / Math.max(1, gesture.distance)));
    camera = { x: center.x - (gesture.center.x - gesture.camera.x) * scale / gesture.camera.scale, y: center.y - (gesture.center.y - gesture.camera.y) * scale / gesture.camera.scale, scale };
  } else {
    const dx = points[0].x - gesture.points[0].x, dy = points[0].y - gesture.points[0].y;
    if (Math.hypot(dx, dy) > 6) moved = true;
    if (!moved) return;
    if (!svg.hasPointerCapture(event.pointerId)) svg.setPointerCapture(event.pointerId);
    camera = { ...gesture.camera, x: gesture.camera.x + dx, y: gesture.camera.y + dy };
  }
  applyCamera();
});
function pointerEnd(event) {
  const point = pointers.get(event.pointerId); if (!point) return;
  const canceled = event.type === "pointercancel";
  if (event.pointerType === "touch") lastTouchAt = performance.now();
  pointers.delete(event.pointerId);
  if (moved || canceled) { suppressClick = true; lastTap = null; }
  else if (event.pointerType === "touch" && point.blank) {
    const now = performance.now();
    if (lastTap && now - lastTap.time < 320 && Math.hypot(lastTap.x - point.x, lastTap.y - point.y) < 24) { zoomAt(1.5, point.x, point.y); lastTap = null; }
    else lastTap = { ...point, time: now };
  }
  if (pointers.size) beginGesture(); else { gesture = null; queueViewSave(); }
}
svg.addEventListener("pointerup", pointerEnd); svg.addEventListener("pointercancel", pointerEnd);
svg.addEventListener("dblclick", event => { if (!event.target.closest(".network-node,.network-edge") && performance.now() - lastTouchAt > 500) { event.preventDefault(); const point = localPoint(event); zoomAt(1.5, point.x, point.y); } });
svg.addEventListener("wheel", event => { event.preventDefault(); const point = localPoint(event); zoomAt(Math.exp(-Math.max(-200, Math.min(200, event.deltaY)) * .002), point.x, point.y); }, { passive: false });
svg.addEventListener("keydown", event => {
  if (event.target !== svg) return;
  const steps = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
  if (steps[event.key]) { event.preventDefault(); const [x, y] = steps[event.key]; camera.x += x; camera.y += y; applyCamera(); queueViewSave(); }
  else if (event.key === "+" || event.key === "=") zoomAt(1.2); else if (event.key === "-") zoomAt(1 / 1.2);
});
new ResizeObserver(entries => { width = Math.max(1, entries[0].contentRect.width); height = Math.max(1, entries[0].contentRect.height); svg.setAttribute("viewBox", `0 0 ${width} ${height}`); applyCamera(); }).observe($("canvas-container"));
$("zoom-in").addEventListener("click", () => viewMode === "3d" ? universe?.zoom(1.2) : zoomAt(1.2)); $("zoom-out").addEventListener("click", () => viewMode === "3d" ? universe?.zoom(1 / 1.2) : zoomAt(1 / 1.2));
$("fit-network").addEventListener("click", fitAll);
$("reset-camera").addEventListener("click", () => { if (viewMode === "3d") { selected.clear(); activePair = null; activeEntry = null; render(); universe?.reset(); return; } camera.scale = 1; if (record?.graph.groups.length) focusGroup(record.graph.groups[0].id); else fitAll(); });
$("group-search").addEventListener("input", () => record && renderGroupList(projectStarMap(record.graph, [...visibleTypes])));
$("only-isolated").addEventListener("change", () => record && renderGroupList(projectStarMap(record.graph, [...visibleTypes])));
$("types-all").addEventListener("click", () => { if (record) { visibleTypes = new Set(record.graph.types.map(type => type.id)); render(); } });
$("types-none").addEventListener("click", () => { visibleTypes.clear(); if (record) render(); });
$("clear-selection").addEventListener("click", () => { selected.clear(); activeEntry = null; activePair = null; render(); });
$("new-type-form").addEventListener("submit", async event => { event.preventDefault(); const name = $("new-type-name").value; if (await mutate(graph => addStarType(graph, name), "添加类型")) $("new-type-name").value = ""; });
$("create-network-link").addEventListener("click", () => openLink()); $("empty-create").addEventListener("click", () => openLink());
$("undo-network").addEventListener("click", undoLast); $("refresh-network").addEventListener("click", () => reload());
$("retry-vocabulary").addEventListener("click", async () => { $("retry-vocabulary").disabled = true; try { await vocabulary.load(); await syncMembers(); } finally { $("retry-vocabulary").disabled = false; } });
document.addEventListener("visibilitychange", () => { if (!document.hidden && store && !busy && !linkDialog.open) { try { vocabulary.readPrivate(); reload(); } catch (error) { message(error.message); } } });
function universeState(view = projectStarMap(record.graph, [...visibleTypes])) {
  return { basePositions: universeLayout.positions, graphId: record.graphId, graph: record.graph, visibleLinks: view.links, selected: [...selected], expanded: [...expanded], activePair, colorFor };
}
function showView(mode, updateURL) {
  viewMode = mode; $("canvas-container").dataset.view = mode;
  svg.toggleAttribute("hidden", mode === "3d"); $("universe-stage").hidden = mode !== "3d";
  $("universe-options").hidden = mode !== "3d";
  $("view-universe").setAttribute("aria-pressed", String(mode === "3d")); $("view-flat").setAttribute("aria-pressed", String(mode === "flat"));
  $("network-title").textContent = mode === "3d" ? "我的单词星图" : "我的单词星网";
  document.title = mode === "3d" ? "ELP | 单词星图" : "ELP | 单词星网";
  $("view-badge").textContent = mode === "3d" ? "3D" : "2D";
  $("canvas-hint").textContent = mode === "3d" ? "拖动旋转 · 滚轮 / 双指缩放 · ＋ 展开来源" : "拖动平移 · 滚轮 / 双指缩放 · 双击空白放大";
  message(mode === "3d" ? "拖动旋转星图；选中词群会聚焦，按加号展开来源。" : "拖动探索星网，点击词群聚焦，按加号展开来源。");
  if (updateURL) { const url = new URL(location.href); url.searchParams.set("view", mode); history.replaceState(null, "", url); }
  if (mode === "flat") applyCamera(); else $("zoom-value").textContent = "3D";
}
async function switchView(mode, updateURL = true) {
  if (busy || linkDialog.open) { message("请先结束当前编辑，再切换视图。"); return; }
  const epoch = ++viewEpoch;
  if (mode === "flat") { universe?.setActive(false); showView("flat", updateURL); return; }
  $("universe-status").textContent = "正在准备三维视图…";
  try {
    if (!universePromise) universePromise = import("./star-universe.mjs").then(({ createStarUniverse }) => createStarUniverse({
      canvas: $("star-universe"), labels: $("universe-labels"), stage: $("universe-stage"),
      onSelect: selectGroup,
      onToggle(id) { expanded.has(id) ? expanded.delete(id) : expanded.add(id); render(); },
      onMember(id) { activeEntry = id; activePair = null; renderInspector(projectStarMap(record.graph, [...visibleTypes])); focusDetails(); },
      onPair(pair) { activePair = pair; activeEntry = null; render(); focusDetails(); },
      onAutoRotate(value) { $("universe-auto-rotate").checked = value; },
      onFailure: universeUnavailable
    }));
    const instance = await universePromise;
    universe = instance;
    if (epoch !== viewEpoch) { instance.setActive(false); return; }
    $("universe-fallback").hidden = true; showView("3d", updateURL); instance.setActive(true); instance.setData(universeState());
    $("universe-status").textContent = "选中即聚焦 · 仅提起可见关系的一层邻居";
  } catch (error) { console.warn("三维星图不可用", error.message); if (epoch === viewEpoch) universeUnavailable("当前设备暂不能显示三维星图，已切换到二维星网；数据保留，可继续管理链接。"); }
}
function universeUnavailable(reason) {
  ++viewEpoch; universe?.dispose(); universe = null; universePromise = null;
  $("star-universe").dataset.state = "unavailable"; showView("flat", false);
  $("universe-fallback").textContent = reason; $("universe-fallback").hidden = false;
}
$("view-universe").addEventListener("click", () => switchView("3d")); $("view-flat").addEventListener("click", () => switchView("flat"));
$("universe-auto-rotate").addEventListener("change", event => universe?.setAutoRotate(event.target.checked));
$("universe-exit-focus").addEventListener("click", () => { selected.clear(); activeEntry = null; activePair = null; render(); });

try {
  store = await openStarMapStore(); await reload();
  await switchView(requestedView, false);
  await vocabulary.load(); await syncMembers();
} catch (error) { message(error.message || "无法打开星图，请返回学习页检查。"); }
