import { writeFile } from "node:fs/promises";

const WORD_LIST_URL = "https://raw.githubusercontent.com/openetymology/OpenEtymology/main/CET6/CET6.txt";
const SITE_URL = "https://openetymology.com/words";
const OUTPUT = new URL("../data/etymology-cet6.json", import.meta.url);
const SOURCE_REPOSITORY = "https://github.com/openetymology/OpenEtymology";
const SOURCE_LICENSE = "CC BY-SA 4.0";

function decodeHtml(value) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#([0-9]+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function cleanText(value) {
  return decodeHtml(String(value || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, ""))
    .replace(/[ \t]+/g, " ")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .trim();
}

function section(html, title) {
  const marker = `<h2 class="section-title">${title}</h2>`;
  const start = html.indexOf(marker);
  if (start < 0) return "";
  const end = html.indexOf('<h2 class="section-title">', start + marker.length);
  return html.slice(start + marker.length, end < 0 ? html.length : end);
}

function firstProse(sectionHtml) {
  const match = sectionHtml.match(/<div class="prose-body whitespace-pre-line">([\s\S]*?)<\/div>/);
  return match ? cleanText(match[1]) : "";
}

function parseMorphemes(sectionHtml) {
  const glosses = [...sectionHtml.matchAll(/<p class="text-sm text-ink-muted">([\s\S]*?)<\/p>/g)];
  const results = [];
  for (const gloss of glosses) {
    const before = sectionHtml.slice(0, gloss.index);
    const tokens = [...before.matchAll(/<span class="text-lg font-display text-copper-dark">([\s\S]*?)<\/span>/g)];
    const form = tokens.length ? cleanText(tokens.at(-1)[1]) : "";
    const meaning = cleanText(gloss[1]);
    if (form && meaning && !results.some(item => item.form === form && item.meaning === meaning)) {
      results.push({ form, meaning });
    }
  }
  return results;
}

function parseEntry(word, html) {
  const etymology = firstProse(section(html, "Etymology"));
  const analysis = firstProse(section(html, "Analysis"));
  const morphemes = parseMorphemes(section(html, "Morpheme Breakdown"));
  if (!etymology && !analysis && !morphemes.length) return null;

  return {
    etymology: etymology ? { summary: etymology } : null,
    morphemes,
    analysis: analysis || "",
    source: {
      name: "OpenEtymology",
      url: `${SITE_URL}/${encodeURIComponent(word)}?mode=encn`,
      repository: SOURCE_REPOSITORY,
      license: SOURCE_LICENSE
    }
  };
}

async function fetchText(url, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 350 * attempt));
    }
  }
  throw lastError;
}

async function main() {
  const wordList = (await fetchText(WORD_LIST_URL))
    .split(/\r?\n/)
    .map(line => line.trim().toLowerCase())
    .filter(Boolean);
  const entries = {};
  const failures = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < wordList.length) {
      const word = wordList[cursor++];
      try {
        const html = await fetchText(`${SITE_URL}/${encodeURIComponent(word)}?mode=encn`);
        const entry = parseEntry(word, html);
        if (entry) entries[word] = entry;
        else failures.push(`${word}: no etymology sections`);
      } catch (error) {
        failures.push(`${word}: ${error.message}`);
      }
      if (Object.keys(entries).length % 100 === 0) console.log(`processed ${Object.keys(entries).length}/${wordList.length}`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));

  const payload = {
    format: "elp-etymology",
    version: 1,
    library: "cet6",
    source: {
      name: "OpenEtymology",
      repository: SOURCE_REPOSITORY,
      wordList: WORD_LIST_URL,
      license: SOURCE_LICENSE,
      retrievedAt: new Date().toISOString()
    },
    wordCount: wordList.length,
    entryCount: Object.keys(entries).length,
    entries
  };
  await writeFile(OUTPUT, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  console.log(`wrote ${Object.keys(entries).length}/${wordList.length} entries to ${OUTPUT.pathname}`);
  if (failures.length) {
    console.log(`skipped ${failures.length} entries`);
    console.log(failures.slice(0, 20).join("\n"));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
