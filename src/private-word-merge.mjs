import { normalizePrivateWordList, privateWordKey } from "./private-words.mjs";
import { ancestors, same } from "./star-map-merge.mjs";
function checkpointAt(context, head) {
  let id = head;
  while (id) {
    const revision = context.revisions.get(id);
    if (Array.isArray(revision.details?.privateWordsAfter)) return normalizePrivateWordList(revision.details.privateWordsAfter);
    id = revision.parents[0];
  }
  return null;
}
function privateCheckpoint(context) { return context.baseId ? checkpointAt(context, context.baseId) : null; }
function reliablePrivateBase(context, local, incoming) {
  const base = privateCheckpoint(context);
  return base && context.incoming && same(checkpointAt(context, context.local.record.headRevisionId), local) && same(checkpointAt(context, context.incoming.record.headRevisionId), incoming) ? base : null;
}
function privateMergePlan(context, local, incoming, choices = {}, mode = "") {
  if (incoming === null) return { words: structuredClone(local), conflicts: [], ready: true, hasBase: false };
  const base = reliablePrivateBase(context, local, incoming), conflicts = [], result = new Map();
  const toMap = words => new Map(words.map(word => [privateWordKey(word.word), word]));
  const a = toMap(local), b = toMap(incoming), old = toMap(base || []);
  if (!base && !["local", "incoming", "additive"].includes(mode)) return { words: [], conflicts, ready: false, needsMode: true, hasBase: false };
  if (!base && mode !== "additive") return { words: structuredClone(mode === "local" ? local : incoming), conflicts, ready: true, hasBase: false };
  const keys = new Set([...a.keys(), ...b.keys(), ...old.keys()]), related = new Map([...keys].map(key => [key, new Set()]));
  if (base) {
    const shared = ancestors(context.baseId, context.revisions);
    for (const payload of [context.local, context.incoming].filter(Boolean)) {
      for (const id of ancestors(payload.record.headRevisionId, context.revisions)) {
        if (shared.has(id)) continue;
        const details = context.revisions.get(id).details;
        if (details?.kind !== "private-rename" || !details.oldWord || !details.newWord) continue;
        const from = privateWordKey(details.oldWord), to = privateWordKey(details.newWord);
        for (const key of [from, to]) if (!related.has(key)) related.set(key, new Set());
        related.get(from).add(to); related.get(to).add(from);
      }
    }
  }
  const seen = new Set();
  for (const key of related.keys()) {
    if (seen.has(key)) continue;
    const component = [], pending = [key];
    while (pending.length) { const id = pending.pop(); if (seen.has(id)) continue; seen.add(id); component.push(id); pending.push(...related.get(id)); }
    component.sort();
    const rows = map => component.filter(id => map.has(id)).map(id => map.get(id));
    const l = rows(a), r = rows(b), baseline = rows(old);
    let values;
    const equivalent = (a, b) => same(a.map(word => ({ ...word, updatedAt: 0 })), b.map(word => ({ ...word, updatedAt: 0 })));
    if (equivalent(l, r)) values = l.map(word => ({ ...word, updatedAt: Math.max(word.updatedAt, b.get(privateWordKey(word.word))?.updatedAt || 0) }));
    else if (base && equivalent(l, baseline)) values = r;
    else if (base && equivalent(r, baseline)) values = l;
    else if (!base && !l.length) values = r;
    else if (!base && !r.length) values = l;
    else {
      const id = JSON.stringify(["private", ...component]), chosen = choices[id];
      conflicts.push({ id, title: `自建词${component.length > 1 ? "改名与编辑" : "修改"}冲突：${component.join(" / ")}`, detail: `本机：${l.map(word => word.word + "：" + word.translations.map(item => item.translation).join("；")).join(" / ") || "已删除"}\n文件：${r.map(word => word.word + "：" + word.translations.map(item => item.translation).join("；")).join(" / ") || "已删除"}`, options: [{ value: "local", label: "采用本机词条结果" }, { value: "incoming", label: "采用文件词条结果" }], selected: ["local", "incoming"].includes(chosen) ? chosen : null });
      values = chosen === "incoming" ? r : l;
    }
    for (const word of values) result.set(privateWordKey(word.word), structuredClone(word));
  }
  return { words: normalizePrivateWordList([...result.values()]), conflicts, ready: conflicts.every(conflict => conflict.selected), hasBase: !!base };
}
export { privateMergePlan, privateCheckpoint, reliablePrivateBase };
