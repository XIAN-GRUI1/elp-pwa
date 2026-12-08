import { makeStarMergeContext, planStarMerge, completeStarMerge } from "./star-map-merge.mjs";
import { privateMergePlan, reliablePrivateBase } from "./private-word-merge.mjs";
function createBackupMergeUI(root, onChange = () => {}) {
  let context, localWords, incomingWords, choices = {}, graphMode = "", privateMode = "", latest;
  const make = (tag, value, className = "") => { const node = document.createElement(tag); if (value) node.textContent = value; if (className) node.className = className; return node; };
  const modeField = (id, title, options, value, action, help) => {
    const field = make("label", title, "merge-choice"), select = make("select"); select.id = id;
    select.append(new Option("请选择处理方式…", ""), ...options.map(option => new Option(option.label, option.value))); select.value = value;
    select.addEventListener("change", () => { action(select.value); render(); }); field.append(select, make("small", help)); return field;
  };
  function render() {
    root.replaceChildren();
    root.append(make("h3", "星图与自建词合并"), make("p", context.reason, "merge-preview-note"));
    const graphOptions = [{ value: "local", label: "保留本机星图" }, { value: "incoming", label: "用文件星图完整覆盖" }, { value: "additive", label: "只追加新增，不传播删除" }];
    if (context.incoming && !context.baseId) root.append(modeField("merge-star-mode", "星图缺少可靠共同历史", graphOptions, graphMode, value => { graphMode = value; }, "不会根据两份快照的缺项猜测删除。只追加保留本机同编号对象，身份与类型重复需明确处理。"));
    const hasPrivateBase = !!reliablePrivateBase(context, localWords, incomingWords);
    if (incomingWords !== null && !hasPrivateBase) root.append(modeField("merge-private-mode", "自建词缺少共同历史检查点", [{ value: "local", label: "保留本机自建词" }, { value: "incoming", label: "采用文件自建词完整结果" }, { value: "additive", label: "保留两边独有词，同名修改单独选择" }], privateMode, value => { privateMode = value; }, "旧备份不能自动识别自建词删除或改名。选择后会在下面显示需要处理的同名冲突。"));
    const graph = planStarMerge(context, choices, graphMode), words = privateMergePlan(context, localWords, incomingWords, choices, privateMode);
    const conflicts = [...graph.conflicts, ...words.conflicts];
    root.append(make("p", graph.graph ? `星图结果：${graph.graph.groups.length} 个词群、${graph.graph.links.length} 条链接；自建词结果：${words.words.length} 个。` : "选择处理方式后生成结果预览。", "merge-preview-note"));
    if (graph.error) root.append(make("p", `结构校验未通过：${graph.error}。请先解决冲突，或取消本次合并。`, "merge-conflict-error"));
    for (const warning of graph.warnings) root.append(make("p", warning, "merge-preview-note"));
    for (const conflict of conflicts) {
      const box = make("section", "", "merge-conflict"), title = make("strong", conflict.title), detail = make("p", conflict.detail || "", "merge-conflict-detail");
      const select = make("select"); select.dataset.conflictId = conflict.id; select.setAttribute("aria-label", conflict.title);
      select.append(new Option("请选择…", ""), ...conflict.options.map(option => new Option(option.label, option.value))); select.value = conflict.selected || "";
      select.addEventListener("change", () => { if (select.value) choices[conflict.id] = select.value; else delete choices[conflict.id]; render(); }); box.append(title, detail, select); root.append(box);
    }
    const ready = graph.ready && words.ready;
    latest = { graph, words, ready };
    onChange(ready);
    root.append(make("p", ready ? "所有必要选择已完成，确认后会先下载含星图的本机安全备份。" : "请完成上面的处理方式与冲突选择，确认按钮才会启用。", "merge-preview-note"));
  }
  return {
    prepare(local, incoming, currentPrivate, remotePrivate) {
      context = makeStarMergeContext(local, incoming); localWords = currentPrivate; incomingWords = remotePrivate;
      choices = {}; graphMode = ""; privateMode = incoming ? "" : "additive"; render();
    },
    finish() {
      if (!latest?.ready) throw new Error("请先完成星图及自建词的冲突选择。");
      return { starMap: completeStarMerge(context, latest.graph.graph, graphMode, latest.words.words), privateWords: latest.words.words };
    }
  };
}
export { createBackupMergeUI };
