const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const fixtures = {
  "data/cet6-core.json": [
    { word: "vigorous", translations: [{ translation: "精力充沛的", type: "adj." }], sentences: [{ sentence: "She took vigorous exercise every morning.", translation: "她每天早上都进行剧烈运动。" }] },
    { word: "energetic", translations: [{ translation: "充满活力的", type: "adj." }] }
  ],
  "data/postgrad-core.json": [{ word: "steady", translations: [{ translation: "稳定的", type: "adj." }] }],
  "data/toefl-core.json": [{ word: "vigorous", translations: [{ translation: "强有力的", type: "adj." }] }],
  "data/sat-core.json": [{ word: "calm", translations: [{ translation: "平静的", type: "adj." }] }],
  "data/entry.json": [{ word: "apple", translations: [{ translation: "苹果", type: "n." }] }],
  "data/etymology-cet6.json": {
    entries: {
      vigorous: {
        etymology: { summary: "来自拉丁语 vigor，意为活力。" },
        morphemes: [{ form: "vigor", meaning: "活力" }, { form: "-ous", meaning: "……的" }]
      }
    }
  }
};

function startServer() {
  const server = http.createServer((req, res) => {
    const clean = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "") || "index.html";
    if (Object.hasOwn(fixtures, clean)) {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(fixtures[clean]));
      return;
    }
    if (clean.startsWith("data/dict-")) {
      res.writeHead(200, { "Content-Type": "application/json" }).end("[]");
      return;
    }
    if (clean.endsWith(".jsonl")) {
      res.writeHead(200, { "Content-Type": "text/plain" }).end('{"word":"vigorous","us":"ˈvɪɡərəs","uk":"ˈvɪɡərəs"}\n');
      return;
    }
    const file = path.resolve(root, clean);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png" };
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" }).end(fs.readFileSync(file));
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server)));
}

test("learning experience upgrades: SRS intervals, speech, shared etymology, and card star links", { timeout: 60000 }, async () => {
  const server = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
    const context = await browser.newContext();
    await context.addInitScript(() => {
      window.__spoken = [];
      class MockUtterance {
        constructor(text) { this.text = text; this.lang = ""; this.rate = 1; this.voice = null; }
      }
      Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: MockUtterance });
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        value: {
          cancel() {},
          getVoices() { return [{ name: "Mock US", lang: "en-US", localService: true }, { name: "Mock UK", lang: "en-GB", localService: true }]; },
          speak(utterance) { window.__spoken.push({ text: utterance.text, lang: utterance.lang }); }
        }
      });
    });

    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${baseUrl}/`);
    await page.waitForFunction(() => document.querySelector("#load-status").textContent === "词库已就绪");

    // 1. Seed a star link between cet6:vigorous and cet6:energetic and verify anti-spoiler + card recall + deep-link.
    await page.evaluate(async () => {
      const model = await import("./src/star-map.mjs");
      const store = await (await import("./src/star-map-store.mjs")).openStarMapStore();
      try {
        const record = await store.read();
        await store.commit(record.headRevisionId, graph => model.addStarLink(graph,
          { source: "cet6", word: "vigorous", translations: [{ translation: "精力充沛的", type: "adj." }] },
          { source: "cet6", word: "energetic", translations: [{ translation: "充满活力的", type: "adj." }] },
          "type:synonym", "link:learn-exp-1"));
      } finally { store.close(); }
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector("#load-status").textContent === "词库已就绪");

    // Select only TOEFL to verify cross-library shared etymology & cross-library phonetic fallback on toefl:vigorous!
    for (const id of ["cet6", "postgrad", "sat"]) {
      await page.locator(`[data-library="${id}"]`).uncheck();
    }
    await page.waitForFunction(() => document.querySelector("#word").textContent === "vigorous");
    assert.match(await page.locator("#word-phonetic").textContent(), /US \/ˈvɪɡərəs\//);

    // Before reveal, star relations must remain hidden (anti-spoiler).
    assert.equal(await page.locator("#star-relations").isVisible(), false);

    // Speech button works with chosen accent; switching to zh-en hides speak button before reveal.
    await page.locator('[data-speech-accent="en-GB"]').click();
    await page.locator("#speak-word-button").click();
    const spoken = await page.evaluate(() => window.__spoken);
    assert.ok(spoken.some(item => item.text === "vigorous" && item.lang === "en-GB"));

    await page.locator('[data-direction="zh-en"]').click();
    assert.equal(await page.locator("#speak-word-button").isVisible(), false);

    // Reveal answer: now speak button, shared etymology, star relations, and SRS interval previews appear!
    await page.locator("#reveal-button").click();
    assert.equal(await page.locator("#speak-word-button").isVisible(), true);
    assert.equal(await page.locator("#etymology").isVisible(), true);
    assert.match(await page.locator("#etymology").textContent(), /拉丁语 vigor/);
    assert.equal(await page.locator("#star-relations").isVisible(), true);
    assert.match(await page.locator("#star-relations summary").textContent(), /星图关联词（1）/);

    // Dynamic SRS preview on rating buttons: 1st easy = 3 天后, mid = 2 天后, hard = 今日再练.
    assert.equal(await page.locator('[data-rating-interval="hard"]').textContent(), "今日再练");
    assert.equal(await page.locator('[data-rating-interval="mid"]').textContent(), "2 天后");
    assert.equal(await page.locator('[data-rating-interval="easy"]').textContent(), "3 天后");

    // Rate easy once -> check saved interval=3, streak=1, then rate again via lookup -> interval=7, streak=2!
    await page.locator('[data-rating="easy"]').click();
    const afterFirst = await page.evaluate(() => JSON.parse(localStorage.getItem("elp-progress-v1"))["toefl:vigorous"]);
    assert.equal(afterFirst.interval, 3);
    assert.equal(afterFirst.streak, 1);

    // Click "继续学习" to get toefl:vigorous again -> easy preview should now be "7 天后"!
    await page.locator("#continue-learning").click();
    await page.locator("#reveal-button").click();
    assert.equal(await page.locator('[data-rating-interval="easy"]').textContent(), "7 天后");

    // Open star relations, click linked word energetic -> opens in lookup view!
    await page.locator("#star-relations summary").click();
    await page.locator("#star-relations .star-relation-item").first().click();
    await page.waitForFunction(() => document.querySelector("#word").textContent === "energetic" || document.querySelector("#definition").textContent.includes("energetic"));
    assert.equal(await page.locator("#return-to-learning").isVisible(), true);
    await page.locator("#return-to-learning").click();

    // Verify deep link to star-map.html?group=... auto-selects vigorous group in flat view.
    await page.goto(`${baseUrl}/star-map.html?view=flat&group=${encodeURIComponent("group:vigorous")}`);
    await page.waitForFunction(() => document.querySelector("#selection-count").textContent.includes("1"));
    assert.match(await page.locator("#selected-groups").textContent(), /vigorous/);

    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});
