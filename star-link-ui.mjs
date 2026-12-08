import { LIBRARIES, DICT_FILES, queryVocabulary } from "./vocabulary.mjs";
import { addStarLink, addStarType, refreshStarMapMembers, starWordKey } from "./star-map.mjs";
import { validateStarBackup } from "./star-map-store.mjs";

function createStarLinkUI(api) {
  const element = id => document.getElementById(id), dialog = element("star-link-dialog");
  const text = (id, value) => { element(id).textContent = value; };
  let context = null, record = null, matches = [], target = null, waitingForPrivate = false, busy = false;
  function summary(saved) {
    text("star-map-summary", saved ? `${saved.graph.groups.length} 个词群 · ${saved.graph.links.length} 条链接` : "星图尚未就绪");
  }
  function types() {
    const select = element("star-link-type"), previous = select.value;
    select.replaceChildren(...record.graph.types.map(type => new Option(type.name, type.id)), new Option("自定义链接类型…", "new"));
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
    element("star-custom-type-field").hidden = select.value !== "new";
  }
  function search() {
    if (!context) return;
    const spelling = element("star-target-query").value.trim();
    const { data, statuses, supplements } = api.vocabulary();
    const result = queryVocabulary(data, statuses, spelling);
    // The graph's strict ASCII spelling rule remains authoritative after lookup.
    matches = result.matches.filter(entry => starWordKey(entry.word) === starWordKey(spelling));
    if (target && !matches.some(entry => entry.source === target.source && starWordKey(entry.word) === starWordKey(target.word))) target = null;
    const list = element("star-target-results"); list.replaceChildren();
    matches.forEach((entry, index) => {
      const label = document.createElement("label"); label.className = "star-target-row";
      const input = document.createElement("input"); input.type = "radio"; input.name = "star-target"; input.value = String(index);
      input.checked = !!target && entry.source === target.source && starWordKey(entry.word) === starWordKey(target.word);
      input.addEventListener("change", () => { target = entry; text("star-link-status", ""); });
      const info = document.createElement("span"), heading = document.createElement("strong"), detail = document.createElement("small");
      heading.textContent = `${entry.word} · ${LIBRARIES[entry.source].label}`;
      detail.textContent = (entry.translations || []).map(item => `${item.type || ""} ${item.translation}`.trim()).join("；") || "暂无释义";
      info.append(heading, detail); label.append(input, info); list.append(label);
    });
    const incomplete = [...result.failed, ...result.pending];
    const missingIndexes = Object.keys(DICT_FILES).filter(id => supplements[id] !== "loaded");
    const complete = result.complete && !missingIndexes.length;
    text("star-search-status", !spelling ? "输入完整英文拼写，在全部词库中选择具体词条。" : incomplete.length
      ? `已找到 ${matches.length} 个词条；查询尚不完整：${incomplete.map(id => LIBRARIES[id].label).join("、")}。可选已找到的词条，或重试缺失词库。`
      : missingIndexes.length ? `已找到 ${matches.length} 个词条；补充词条索引尚未就绪：${missingIndexes.map(id => LIBRARIES[id].label).join("、")}。可选择已找到的词条，完整查重后才能新建。`
      : matches.length ? `全部词库查询完成，共 ${matches.length} 个词条。` : "全部词库均未找到该拼写，可以添加到自建词库后继续。" );
    element("star-retry-libraries").hidden = complete;
    element("star-create-private").hidden = !spelling || !complete || matches.length > 0;
  }
  async function open() {
    if (context || busy) return;
    const current = api.current();
    if (current.reason) { text("star-card-status", current.reason); return; }
    if (!current.word) { text("star-card-status", "当前没有可建链的词条。"); return; }
    context = { word: structuredClone(current.word) }; target = null; api.pause();
    try {
      record = await api.read(); text("star-card-status", ""); text("star-link-source", `${context.word.word} · ${LIBRARIES[context.word.source].label}`);
      text("star-link-status", ""); element("star-target-query").value = ""; element("star-custom-type").value = "";
      types(); search(); dialog.showModal(); element("star-target-query").focus();
    } catch (error) { context = null; api.resume(); text("star-card-status", error.message || "星图暂时无法打开。"); }
  }
  dialog.addEventListener("close", () => { context = null; target = null; waitingForPrivate = false; api.resume(); });
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  element("star-link-close").addEventListener("click", () => { if (!busy) dialog.close(); });
  element("star-link-cancel").addEventListener("click", () => { if (!busy) dialog.close(); });
  element("create-star-link").addEventListener("click", open);
  element("star-target-query").addEventListener("input", () => { target = null; text("star-link-status", ""); search(); });
  element("star-link-type").addEventListener("change", () => { element("star-custom-type-field").hidden = element("star-link-type").value !== "new"; });
  element("star-retry-libraries").addEventListener("click", async () => {
    element("star-retry-libraries").disabled = true;
    try { await api.retry(); search(); } catch (error) { text("star-link-status", error.message); }
    finally { element("star-retry-libraries").disabled = false; }
  });
  element("star-create-private").addEventListener("click", () => { waitingForPrivate = true; api.createPrivate(element("star-target-query").value.trim()); });
  element("star-link-form").addEventListener("submit", async event => {
    event.preventDefault(); if (busy) return;
    if (!target) { text("star-link-status", "请先选择一个具体目标词条。"); return; }
    const chosenTarget = structuredClone(target), chosenType = element("star-link-type").value, chosenName = element("star-custom-type").value, source = structuredClone(context.word);
    busy = true; element("star-link-save").disabled = true; element("star-link-form").inert = true;
    try {
      const next = await api.commit(record.headRevisionId, graph => {
        graph = refreshStarMapMembers(graph, api.vocabulary().data, api.vocabulary().statuses);
        let typeId = chosenType;
        if (typeId === "new") { typeId = `type:${crypto.randomUUID()}`; graph = addStarType(graph, chosenName, typeId); }
        graph = addStarLink(graph, source, chosenTarget, typeId);
        return refreshStarMapMembers(graph, api.vocabulary().data, api.vocabulary().statuses);
      });
      summary(next); api.onChanged?.(next); dialog.close(); text("star-card-status", "链接已保存到本机星图。");
    } catch (error) { text("star-link-status", error.message || "未能保存链接，请重试。"); }
    finally { busy = false; element("star-link-save").disabled = false; element("star-link-form").inert = false; }
  });
  element("export-star-map").addEventListener("click", async () => {
    try { api.download(await api.backup(), "ELP-星图备份.json"); text("star-backup-status", "已导出星图、端点快照及变更历史。也可通过统一学习备份一起导出。"); }
    catch (error) { text("star-backup-status", error.message); }
  });
  element("star-map-file").addEventListener("change", async event => {
    const file = event.target.files?.[0]; event.target.value = ""; if (!file) return;
    try {
      if (file.size > 25 * 1024 * 1024) throw new Error("星图备份超过 25 MB，未恢复。");
      const payload = validateStarBackup(JSON.parse(await file.text())), current = await api.read();
      if (!confirm(`恢复会覆盖本机星图（${current.graph.groups.length} 个词群、${current.graph.links.length} 条链接），以文件中的 ${payload.record.graph.groups.length} 个词群、${payload.record.graph.links.length} 条链接为准。会先下载本机安全备份；学习记录和自建词库保留。确定继续吗？`)) return;
      api.download(await api.backup(), "ELP-星图恢复前备份.json");
      const restored = await api.restore(current.headRevisionId, payload);
      summary(restored); api.onChanged?.(restored); text("star-backup-status", "星图已恢复；学习记录和自建词库保留。缺失词条可通过端点快照识别。");
    } catch (error) { text("star-backup-status", error.message || "恢复失败，原星图保留。"); }
  });
  return {
    summary, isActive: () => !!context, waitingForPrivate: () => waitingForPrivate,
    refresh: () => { if (dialog.open && !waitingForPrivate && !busy) search(); },
    finishPrivate(word) {
      if (!waitingForPrivate || !context) return;
      record = api.record(); waitingForPrivate = false; element("star-target-query").value = word.word;
      target = { ...word, source: "private" }; search(); text("star-link-status", "自建词已保存并选中，请选择链接类型后保存。");
    },
    cancelPrivate() { waitingForPrivate = false; },
    unavailable(message) { text("star-map-summary", message); }
  };
}
export { createStarLinkUI };
