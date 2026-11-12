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
function searchScore(fields, query, exact = false, logic = "all") {
  const word = fields.find(field => field.type === "单词")?.text || "";
  const supportingFields = fields.filter(field => field.type !== "单词").map(field => field.text);
  const values = fields.map(field => field.text);
  const terms = [...new Set(query.split(/\s+/).filter(Boolean))];
  const matchesTerm = (value, term) => exact ? value === term : value.includes(term);
  const matchedTerms = terms.filter(term => values.some(value => matchesTerm(value, term)));
  if (logic === "any" ? matchedTerms.length === 0 : matchedTerms.length !== terms.length) return 0;
  if (terms.length > 1) {
    const exactTermMatches = matchedTerms.filter(term => values.some(value => value === term)).length;
    const wordTermMatches = matchedTerms.filter(term => matchesTerm(word, term)).length;
    return 100 + matchedTerms.length * 40 + exactTermMatches * 15 + wordTermMatches * 10;
  }
  if (word === query) return 400;
  if (!exact && word.startsWith(query)) return 300;
  if (supportingFields.some(value => value === query)) return 250;
  if (exact) return 0;
  if (!exact && word.includes(query)) return 200;
  if (!exact && supportingFields.some(value => value.includes(query))) return 100;
  return 0;
}
function matchingSearchSources(fields, query, exact = false) {
  const terms = [...new Set(query.split(/\s+/).filter(Boolean))];
  return uniqueBy(fields.filter(field => terms.some(term => exact ? field.text === term : field.text.includes(term))), field => `${field.type}\u001f${field.display}`);
}
function matchedSearchEntries(searchIndex, query, limit, exact = false, logic = "all") {
  const entries = [];
  let total = 0;
  const precedes = (a, b) => a.score > b.score || (a.score === b.score && a.index < b.index);
  searchIndex.forEach((entry, index) => {
    const score = searchScore(entry.fields, query, exact, logic);
    if (!score) return;
    total += 1;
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
  });
  return { entries, total };
}

export { uniqueBy, normalizeMeaning, normalizeSearchText, searchFields, searchScore, matchingSearchSources, matchedSearchEntries };
