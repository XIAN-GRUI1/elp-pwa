const DERIVED_INDEX_VERSION = 1;

function uniqueBy(items, keyFor) { const seen = new Set(); return items.filter(item => { const key = keyFor(item); if (seen.has(key)) return false; seen.add(key); return true; }); }
function normalizeMeaning(value) { return String(value || "").replace(/^\([^)]{1,12}\)\s*/, "").replace(/\s*[<＜]\s*$/, "").replace(/\s*([,，;；])\s*/g, "$1").trim(); }
function normalizeSearchText(value) { const normalized = String(value || "").normalize("NFKC").toLocaleLowerCase("zh-CN"); return normalizeMeaning(normalized).replace(/\s+/g, " ").trim(); }

function searchFields(word) {
  const fields = [
    { type: "单词", value: word.word },
    ...(word.translations || []).map(item => ({ type: "释义", value: item?.translation })),
    ...(word.phrases || []).flatMap(item => [
      { type: "短语", value: item?.phrase },
      { type: "短语译文", value: item?.translation }
    ]),
    ...(word.sentences || []).flatMap(item => [
      { type: "例句", value: item?.sentence },
      { type: "例句译文", value: item?.translation }
    ]),
    ...(word.examSentences || []).map(item => ({ type: "真题句子", value: item?.sentence }))
  ];
  return uniqueBy(fields.flatMap(({ type, value }) => {
    const display = normalizeMeaning(value);
    const normalized = normalizeSearchText(display);
    return normalized ? [...new Set([normalized, ...normalized.split(/[,，;；、|/]+/).map(item => item.trim()).filter(Boolean)])]
      .map(text => ({ type, text, display })) : [];
  }), field => `${field.type}\u001f${field.text}\u001f${field.display}`);
}

function queryTerms(query) {
  const parts = String(query || "").split(/\s+/);
  const terms = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part && !terms.includes(part)) terms.push(part);
  }
  return terms;
}

function scoreFieldsWithTerms(fields, query, terms, exact = false, logic = "all") {
  const termCount = terms.length;
  if (!termCount) return 0;
  let word = "";
  for (let i = 0; i < fields.length; i += 1) {
    if (fields[i].type === "单词") { word = fields[i].text; break; }
  }
  if (termCount === 1) {
    const term = terms[0];
    if (word === term) return 400;
    if (!exact && word.startsWith(term)) return 300;
    let exactSupport = false;
    let partialSupport = false;
    for (let i = 0; i < fields.length; i += 1) {
      const field = fields[i];
      if (field.type === "单词") continue;
      if (field.text === term) { exactSupport = true; break; }
      if (!exact && !partialSupport && field.text.includes(term)) partialSupport = true;
    }
    if (exactSupport) return 250;
    if (exact) return 0;
    if (word.includes(term)) return 200;
    if (partialSupport) return 100;
    return 0;
  }

  let matchedCount = 0;
  let exactTermMatches = 0;
  let wordTermMatches = 0;
  for (let t = 0; t < termCount; t += 1) {
    const term = terms[t];
    let termMatched = false;
    let termExact = false;
    for (let i = 0; i < fields.length; i += 1) {
      const text = fields[i].text;
      if (text === term) { termMatched = true; termExact = true; break; }
      if (!exact && text.includes(term)) termMatched = true;
    }
    if (termMatched) {
      matchedCount += 1;
      if (termExact) exactTermMatches += 1;
      if (exact ? word === term : word.includes(term)) wordTermMatches += 1;
    } else if (logic !== "any") {
      return 0;
    }
  }
  if (matchedCount === 0) return 0;
  return 100 + matchedCount * 40 + exactTermMatches * 15 + wordTermMatches * 10;
}

function searchScore(fields, query, exact = false, logic = "all") {
  return scoreFieldsWithTerms(fields, query, queryTerms(query), exact, logic);
}

function matchingSearchSources(fields, query, exact = false) {
  const terms = queryTerms(query);
  return uniqueBy(fields.filter(field => terms.some(term => exact ? field.text === term : field.text.includes(term))), field => `${field.type}\u001f${field.display}`);
}

function matchedSearchEntries(searchIndex, query, limit, exact = false, logic = "all") {
  const terms = queryTerms(query);
  if (!terms.length) return { entries: [], total: 0 };
  const entries = [];
  let total = 0;
  const precedes = (a, b) => a.score > b.score || (a.score === b.score && a.index < b.index);
  for (let index = 0; index < searchIndex.length; index += 1) {
    const entry = searchIndex[index];
    const score = scoreFieldsWithTerms(entry.fields, query, terms, exact, logic);
    if (!score) continue;
    total += 1;
    if (limit <= 0) continue;
    const last = entries[entries.length - 1];
    if (entries.length >= limit && score < last.score) continue;
    const candidate = { ...entry, index, score };
    let low = 0;
    let high = entries.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (precedes(candidate, entries[middle])) high = middle;
      else low = middle + 1;
    }
    if (low < limit) {
      entries.splice(low, 0, candidate);
      if (entries.length > limit) entries.pop();
    }
  }
  return { entries, total };
}

function libraryContentSignature(libraryId, entries) {
  if (!Array.isArray(entries)) return `${DERIVED_INDEX_VERSION}:${libraryId}:0`;
  let hash = 2166136261;
  let translations = 0;
  let phrases = 0;
  let sentences = 0;
  let exams = 0;
  const step = Math.max(1, Math.floor(entries.length / 256));
  for (let i = 0; i < entries.length; i += 1) {
    const item = entries[i];
    const tLen = item?.translations?.length || 0;
    const pLen = item?.phrases?.length || 0;
    const sLen = item?.sentences?.length || 0;
    const eLen = item?.examSentences?.length || 0;
    translations += tLen;
    phrases += pLen;
    sentences += sLen;
    exams += eLen;
    if (i % step === 0 || i === entries.length - 1) {
      const sample = `${item?.word || ""}|${tLen}|${pLen}|${sLen}|${eLen}|${item?.translations?.[0]?.translation || ""}`;
      for (let c = 0; c < sample.length; c += 1) hash = Math.imul(hash ^ sample.charCodeAt(c), 16777619);
    }
  }
  return `v${DERIVED_INDEX_VERSION}:${libraryId}:${entries.length}:${translations}:${phrases}:${sentences}:${exams}:${(hash >>> 0).toString(16)}`;
}

function buildLibrarySearchRecords(libraryId, entries) {
  if (!Array.isArray(entries)) return [];
  const records = new Array(entries.length);
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    records[i] = { word: entry.word, source: libraryId, fields: searchFields(entry) };
  }
  return records;
}

export { DERIVED_INDEX_VERSION, uniqueBy, normalizeMeaning, normalizeSearchText, searchFields, searchScore, matchingSearchSources, matchedSearchEntries, libraryContentSignature, buildLibrarySearchRecords };
