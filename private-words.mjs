function finiteNumber(value, fallback = 0) { const number = Number(value); return Number.isFinite(number) ? number : fallback; }
function privateWordKey(word) { return String(word || "").normalize("NFKC").trim().toLocaleLowerCase("en-US"); }
function splitPrivateValues(value) { return String(value || "").split(/[;；\r\n]+/).map(item => item.trim()).filter(Boolean); }
function privatePairList(value, leftKey, rightKey) {
  const rows = Array.isArray(value) ? value : splitPrivateValues(value);
  return rows.map(item => {
    if (typeof item === "string") {
      const separator = item.indexOf("|");
      return { [leftKey]: (separator < 0 ? item : item.slice(0, separator)).trim(), [rightKey]: separator < 0 ? "" : item.slice(separator + 1).trim() };
    }
    if (!item || typeof item !== "object") return null;
    const left = String(item[leftKey] || item.phrase || item.sentence || "").trim();
    const right = String(item[rightKey] || item.translation || "").trim();
    return left ? { [leftKey]: left, [rightKey]: right } : null;
  }).filter(Boolean);
}
function normalizePrivateWord(value, fallbackUpdatedAt = Date.now()) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const word = String(value.word || "").normalize("NFKC").trim();
  if (!word) return null;
  const rawTranslations = Array.isArray(value.translations) ? value.translations : value.meanings || value.meaning || value.translation || [];
  const translations = (Array.isArray(rawTranslations) ? rawTranslations : splitPrivateValues(rawTranslations)).map(item => {
    if (typeof item === "string") return { translation: item.trim(), type: String(value.type || "").trim() };
    if (!item || typeof item !== "object") return null;
    const translation = String(item.translation || item.meaning || "").trim();
    return translation ? { translation, type: String(item.type || value.type || "").trim() } : null;
  }).filter(item => item?.translation);
  const phonetics = value.phonetics && typeof value.phonetics === "object" ? value.phonetics : {};
  const now = Date.now();
  const createdAt = Math.max(0, Math.round(finiteNumber(value.createdAt, now)));
  const updatedAt = Math.max(createdAt, Math.round(finiteNumber(value.updatedAt, fallbackUpdatedAt)));
  return {
    word,
    translations,
    phrases: privatePairList(value.phrases, "phrase", "translation"),
    sentences: privatePairList(value.sentences, "sentence", "translation"),
    phonetics: {
      us: phonetics.us ?? value.phonetic_us ?? value.phoneticUS ?? "",
      uk: phonetics.uk ?? value.phonetic_uk ?? value.phoneticUK ?? ""
    },
    sourceBooks: Array.isArray(value.sourceBooks) ? value.sourceBooks.filter(item => typeof item === "string") : ["自建词库"],
    createdAt,
    updatedAt
  };
}
function normalizePrivateWordList(words) {
  const unique = new Map();
  (Array.isArray(words) ? words : []).forEach(value => {
    const word = normalizePrivateWord(value);
    if (!word || !word.translations.length) return;
    const key = privateWordKey(word.word);
    const existing = unique.get(key);
    if (!existing || word.updatedAt > existing.updatedAt || (word.updatedAt === existing.updatedAt && JSON.stringify(word) > JSON.stringify(existing))) unique.set(key, word);
  });
  return [...unique.values()].sort((a, b) => a.word.localeCompare(b.word, "en", { sensitivity: "base" }));
}
function mergePrivateWordLists(current, incoming) {
  const merged = new Map();
  [...(current || []), ...(incoming || [])].forEach(value => {
    const word = normalizePrivateWord(value);
    if (!word || !word.translations.length) return;
    const key = privateWordKey(word.word);
    const existing = merged.get(key);
    if (!existing || word.updatedAt > existing.updatedAt || (word.updatedAt === existing.updatedAt && JSON.stringify(word) > JSON.stringify(existing))) merged.set(key, word);
  });
  return normalizePrivateWordList([...merged.values()]);
}
function parseDelimitedRows(content, delimiter) {
  const text = String(content || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = []; let field = ""; let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === "\"" && text[index + 1] === "\"") { field += "\""; index += 1; }
      else if (character === "\"") quoted = false;
      else field += character;
    } else if (character === "\"" && !field) quoted = true;
    else if (character === delimiter) { row.push(field); field = ""; }
    else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field); field = "";
      if (row.some(value => value.trim())) rows.push(row);
      row = [];
    } else field += character;
  }
  if (quoted) throw new Error("表格文件中的引号没有成对闭合。");
  row.push(field);
  if (row.some(value => value.trim())) rows.push(row);
  return rows;
}
function privateColumnKey(value) { return String(value || "").normalize("NFKC").toLocaleLowerCase("zh-CN").replace(/[\s_\-()（）]/g, ""); }
function parsePrivateTabular(text, delimiter) {
  const rows = parseDelimitedRows(text, delimiter);
  if (rows.length < 2) throw new Error("表格需要一行列名和至少一行词条。");
  const aliases = {
    word: ["word", "headword", "单词", "英文", "英文单词", "词汇"], meaning: ["meaning", "meanings", "translation", "chinesemeaning", "释义", "中文释义", "中文"],
    type: ["type", "pos", "partofspeech", "词性"], phoneticUs: ["phoneticus", "usphonetic", "ipaus", "美音", "美式音标"], phoneticUk: ["phoneticuk", "ukphonetic", "ipauk", "英音", "英式音标"],
    phrases: ["phrase", "phrases", "短语"], sentences: ["sentence", "sentences", "例句"]
  };
  const headers = rows[0].map(privateColumnKey);
  const columns = Object.fromEntries(Object.entries(aliases).map(([field, names]) => [field, headers.findIndex(header => names.some(name => header === privateColumnKey(name)))]));
  if (columns.word < 0 || columns.meaning < 0) throw new Error("找不到必需列。请至少提供“单词”和“中文释义”列。");
  const valueAt = (row, index) => index < 0 ? "" : String(row[index] || "").trim();
  return rows.slice(1).map((row, index) => ({ rowNumber: index + 2, value: {
    word: valueAt(row, columns.word), meaning: valueAt(row, columns.meaning), type: valueAt(row, columns.type),
    phonetics: { us: valueAt(row, columns.phoneticUs), uk: valueAt(row, columns.phoneticUk) },
    phrases: valueAt(row, columns.phrases), sentences: valueAt(row, columns.sentences)
  } }));
}
function parsePrivateJson(text) {
  const payload = JSON.parse(String(text || "").replace(/^\uFEFF/, ""));
  const words = Array.isArray(payload) ? payload : Array.isArray(payload?.words) ? payload.words : Array.isArray(payload?.entries) ? payload.entries : null;
  if (!words) throw new Error("JSON 顶层需为词条数组，或包含 words / entries 数组。");
  return words.map((value, index) => ({ rowNumber: index + 1, value }));
}

export { privateWordKey, splitPrivateValues, privatePairList, normalizePrivateWord, normalizePrivateWordList, mergePrivateWordLists, parsePrivateTabular, parsePrivateJson };
