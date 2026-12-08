const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const fixtures = {
  "data/cet6-core.json": [
    { word: "vigorous", translations: [{ translation: "精力充沛的", type: "adj." }], phrases: [{ phrase: "vigorous debate", translation: "激烈辩论" }] },
    { word: "energetic", translations: [{ translation: "充满活力的", type: "adj." }] },
    { word: "energy", translations: [{ translation: "能量", type: "n." }] }
  ],
  "data/postgrad-core.json": [{ word: "steady", translations: [{ translation: "稳定的", type: "adj." }] }],
  "data/toefl-core.json": [{ word: "vivid", translations: [{ translation: "生动的", type: "adj." }] }],
  "data/sat-core.json": [{ word: "calm", translations: [{ translation: "平静的", type: "adj." }] }],
  "data/entry.json": [{ word: "apple", translations: [{ translation: "苹果", type: "n." }] }],
  "data/etymology-cet6.json": { entries: {} }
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
      res.writeHead(200, { "Content-Type": "text/plain" }).end("");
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

test("Data Worker indexing, IndexedDB derived cache reuse, overflow fallback, and cross-tab sync", { timeout: 60000 }, async () => {
  const server = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
    const context = await browser.newContext();
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    // 1. Cold load: Worker indexes libraries and persists derived indexes to IndexedDB.
    const page1 = await context.newPage();
    const errors = [];
    page1.on("pageerror", error => errors.push(error.message));
    await page1.goto(`${baseUrl}/`);
    await page1.waitForFunction(() => document.querySelector("#load-status").textContent === "词库已就绪");
    await page1.waitForFunction(() => window.__elpPerf && window.__elpPerf().mode === "worker" && window.__elpPerf().cacheMisses > 0);

    // Search executes through the Data Worker cleanly.
    await page1.locator("#search-input").fill("辩论");
    await page1.waitForFunction(() => document.querySelector("#result-count").textContent === "1 条");
    assert.match(await page1.locator("#result-list").textContent(), /vigorous/);

    // 2. Warm reload: Worker hits IndexedDB derived index cache!
    await page1.reload();
    await page1.waitForFunction(() => document.querySelector("#load-status").textContent === "词库已就绪");
    await page1.waitForFunction(() => window.__elpPerf && window.__elpPerf().cacheHits > 0);
    assert.match(await page1.locator("#storage-usage-status").textContent(), /IndexedDB/);

    // 3. Cross-tab sync: open Tab 2, rate a word in Tab 1 -> Tab 2 stats update live!
    const page2 = await context.newPage();
    page2.on("pageerror", error => errors.push(error.message));
    await page2.goto(`${baseUrl}/`);
    await page2.waitForFunction(() => document.querySelector("#load-status").textContent === "词库已就绪");
    assert.equal(await page2.locator("#stat-learned").textContent(), "0");

    await page1.locator("#reveal-button").click();
    await page1.locator('[data-rating="easy"]').click();
    await page2.waitForFunction(() => document.querySelector("#stat-learned").textContent === "1");

    // 4. localStorage QuotaExceeded overflow gracefully saves incrementally to IndexedDB and survives reload!
    await page1.evaluate(() => {
      const orig = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "elp-events-v1" || key === "elp-progress-v1") {
          const err = new DOMException("Quota exceeded", "QuotaExceededError");
          throw err;
        }
        return orig.call(this, key, value);
      };
    });
    await page1.locator("#reveal-button").click();
    await page1.locator('[data-rating="mid"]').click();
    await page1.waitForFunction(() => localStorage.getItem("elp-storage-mode-v1") === "idb-overflow");

    // Wait briefly for incremental IDB transaction to commit, then reload and verify both ratings survived via IDB!
    await page1.waitForTimeout(200);
    await page1.reload();
    await page1.waitForFunction(() => document.querySelector("#load-status").textContent === "词库已就绪");
    await page1.waitForFunction(() => document.querySelector("#stat-learned").textContent === "2");

    await page2.close();
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});
