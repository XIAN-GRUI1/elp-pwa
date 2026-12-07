import { LIBRARIES } from "./vocabulary.mjs";
import { starWordKey } from "./star-map.mjs";

const groupIdFor = key => `group:${encodeURIComponent(key)}`;
const entryIdFor = (source, key) => `entry:${encodeURIComponent(source)}:${encodeURIComponent(key)}`;

function meaningSummary(translations) {
  if (!Array.isArray(translations)) return "";
  return translations
    .map(item => `${item?.type ? `${item.type} ` : ""}${String(item?.translation || "").trim()}`.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join("；");
}

function liveEntryFor(data, source, key) {
  const list = data?.[source];
  if (!Array.isArray(list)) return null;
  return list.find(item => {
    try { return starWordKey(item?.word) === key; } catch { return false; }
  }) || null;
}

function linkedWordsForCard(graph, word, data = null) {
  if (!graph || !word?.word || !word?.source) {
    return { groupId: "", hasGroup: false, directLinks: [], otherSourceLinks: [], totalCount: 0 };
  }
  let key;
  try {
    key = starWordKey(word.word);
  } catch {
    return { groupId: "", hasGroup: false, directLinks: [], otherSourceLinks: [], totalCount: 0 };
  }
  const groupId = groupIdFor(key);
  const exactEntryId = entryIdFor(word.source, key);
  const groups = Array.isArray(graph.groups) ? graph.groups : [];
  const entries = Array.isArray(graph.entries) ? graph.entries : [];
  const types = Array.isArray(graph.types) ? graph.types : [];
  const links = Array.isArray(graph.links) ? graph.links : [];
  const hasGroup = groups.some(group => group.id === groupId);
  if (!hasGroup || !links.length) {
    return { groupId, hasGroup, directLinks: [], otherSourceLinks: [], totalCount: 0 };
  }
  const entryById = new Map(entries.map(entry => [entry.id, entry]));
  const typeById = new Map(types.map(type => [type.id, type]));
  const directLinks = [];
  const otherSourceLinks = [];

  for (const link of links) {
    const from = entryById.get(link.fromId);
    const to = entryById.get(link.toId);
    if (!from || !to) continue;
    let selfEntry = null;
    let otherEntry = null;
    if (from.groupId === groupId) { selfEntry = from; otherEntry = to; }
    else if (to.groupId === groupId) { selfEntry = to; otherEntry = from; }
    else continue;

    const live = liveEntryFor(data, otherEntry.source, otherEntry.key);
    const targetWord = live?.word || otherEntry.snapshot?.word || otherEntry.key;
    const targetMeaning = meaningSummary(live?.translations?.length ? live.translations : otherEntry.snapshot?.translations);
    const typeName = typeById.get(link.typeId)?.name || "关联";
    const item = {
      linkId: link.id,
      typeId: link.typeId,
      typeName,
      scope: selfEntry.id === exactEntryId ? "exact" : "group",
      selfSource: selfEntry.source,
      selfSourceLabel: LIBRARIES[selfEntry.source]?.label || selfEntry.source,
      targetEntryId: otherEntry.id,
      targetGroupId: otherEntry.groupId,
      targetWord,
      targetSource: otherEntry.source,
      targetSourceLabel: LIBRARIES[otherEntry.source]?.label || otherEntry.source,
      targetMeaning,
      availableInData: Boolean(live)
    };
    if (item.scope === "exact") directLinks.push(item);
    else otherSourceLinks.push(item);
  }

  const compare = (a, b) => a.typeName.localeCompare(b.typeName, "zh-CN")
    || a.targetWord.localeCompare(b.targetWord, "en")
    || a.targetSource.localeCompare(b.targetSource);
  directLinks.sort(compare);
  otherSourceLinks.sort(compare);

  return {
    groupId,
    hasGroup,
    directLinks,
    otherSourceLinks,
    totalCount: directLinks.length + otherSourceLinks.length
  };
}

export { linkedWordsForCard };
