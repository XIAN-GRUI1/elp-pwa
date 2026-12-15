const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const fixtures = Array.from({ length: 25 }, (_, i) => ({ word: `fixtureword${String(i).padStart(2, '0')}`, translations: [{ translation: `测试释义${i}`, type: 'n' }] }));

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
test(`learning lookup, scoring, continuation and mode switching ${viewport.width}px`, { timeout: 120000 }, async () => {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }[path.extname(file)] || 'application/octet-stream';
    fs.readFile(file, (err, data) => { if (err) res.writeHead(404).end(); else res.writeHead(200, { 'Content-Type': type }).end(data); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
    const context = await browser.newContext({ serviceWorkers: 'block', viewport });
    await context.addInitScript(instant => {
      const NativeDate = Date;
      window.Date = class extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [instant])); }
        static now() { return instant; }
      };
    }, Math.floor(Date.now() / 60000) * 60000 + 30000);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/data/**', route => {
      const url = route.request().url();
      if (url.endsWith('cet6-core.json')) return route.fulfill({ json: fixtures });
      if (url.endsWith('.jsonl')) return route.fulfill({ body: '' });
      return route.fulfill({ json: url.includes('etymology') ? { entries: {} } : [] });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪', null, { timeout: 30000 });
    const lookup = await page.evaluate(async () => (await import('./src/app.js')).queryAllVocabulary(' FIXTUREWORD00 '));
    assert.equal(lookup.complete, true);
    assert.deepEqual(lookup.matches.map(item => item.source), ['cet6']);
    await page.locator('#reveal-button').click();
    const before = await page.locator('#word').textContent();
    await page.locator('#search-input').fill('fixtureword00');
    await page.locator('#result-list button').first().click();
    assert.equal(await page.locator('#word').textContent(), 'fixtureword00');
    await page.locator('#return-to-learning').click();
    assert.equal(await page.locator('#word').textContent(), before);
    assert.equal(await page.locator('#definition').isVisible(), true);
    for (let i = 0; i < 20; i++) {
      if (i) await page.locator('#reveal-button').click();
      await page.locator('[data-rating="easy"]').click();
    }
    assert.equal(await page.locator('#continue-learning').isVisible(), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-events-v1')).length), 20);
    await page.locator('#continue-learning').click();
    assert.equal(await page.locator('#study-card').isVisible(), true);
    for (const direction of ['en-zh', 'zh-en', 'random']) {
      await page.locator(`[data-direction="${direction}"]`).click();
      for (const revealed of [false, true]) {
        if (revealed) await page.locator('#reveal-button').click();
        const snapshot = await page.evaluate(() => ({ word: document.querySelector('#word').textContent, direction: document.querySelector('#word-source').textContent, index: document.querySelector('#word-index').textContent, events: localStorage.getItem('elp-events-v1') }));
        await page.locator('#search-input').fill('fixtureword00');
        await page.locator('#result-list button').first().click();
        await page.locator('#search-input').fill('fixtureword01');
        await page.locator('#result-list button').first().click();
        await page.locator('#return-to-learning').click();
        assert.equal(await page.locator('#word').textContent(), snapshot.word);
        assert.equal(await page.locator('#word-source').textContent(), snapshot.direction);
        assert.equal(await page.locator('#word-index').textContent(), snapshot.index);
        assert.equal(await page.locator('#definition').isVisible(), revealed);
        assert.equal(await page.evaluate(() => localStorage.getItem('elp-events-v1')), snapshot.events);
      }
    }
    await page.locator('[data-direction="en-zh"]').click();
    await page.locator('[data-mode="quiz"]').click();
    assert.equal(await page.locator('#quiz-options').isVisible(), true);
    await page.locator('[data-mode="review"]').click();
    assert.equal(await page.locator('#mode-title').textContent(), '间隔复习');
    await page.locator('[data-mode="learn"]').click();
    assert.equal(await page.locator('#study-card').isVisible(), true);
    await page.locator('#reveal-button').click();
    await page.locator('[data-rating="mid"]').click();
    await page.locator('[data-mode="loop-review"]').click();
    assert.match(await page.locator('#loop-review-status').textContent(), /已找到 1 个词/);
    await page.locator('#reveal-button').click();
    await page.locator('[data-rating="easy"]').click();
    assert.equal(await page.locator('#study-card').isVisible(), true);
    await page.locator('[data-mode="spelling"]').click();
    const meaning = await page.locator('#spelling-meaning').textContent();
    const number = Number(meaning.match(/测试释义(\d+)/)[1]);
    await page.locator('#spelling-input').fill(`fixtureword${String(number).padStart(2, '0')}`);
    await page.locator('#spelling-input').press('Enter');
    assert.equal(await page.locator('#spelling-next').isVisible(), true);
    await page.locator('#spelling-next').click();
    await page.locator('[data-spelling-kind="partial"]').click();
    const partialMeaning = await page.locator('#spelling-meaning').textContent();
    const partialWord = `fixtureword${String(Number(partialMeaning.match(/测试释义(\d+)/)[1])).padStart(2, '0')}`;
    const missing = await page.locator('#spelling-pattern').evaluate(node => [...node.children].map((child, index) => child.matches('input') ? index : -1).filter(index => index >= 0));
    for (let i = 0; i < missing.length; i++) await page.locator('.spelling-slot-input').nth(i).fill(partialWord[missing[i]]);
    await page.locator('#spelling-fuzzy').check();
    await page.locator('#spelling-check').click();
    assert.equal(await page.locator('#spelling-next').isVisible(), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-events-v1')).at(-1).rating), 'mid');
    await page.locator('#spelling-next').press('Enter');
    const sameMeaning = await page.locator('#spelling-meaning').textContent();
    await page.keyboard.press('Shift+s');
    assert.equal(await page.locator('#spelling-meaning').textContent(), sameMeaning);
    assert.equal(await page.locator('[data-spelling-kind="full"]').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('1');
    assert.equal(await page.locator('#spelling-fuzzy').isChecked(), true);
    await page.keyboard.press('Alt');
    assert.equal(await page.locator('#spelling-answer').isVisible(), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-events-v1')).at(-1).rating), 'hard');
    await page.locator('[data-mode="quiz"]').click();
    const quizWord = await page.locator('#word').textContent();
    await page.locator(`.quiz-option:not([data-answer="${quizWord}"])`).first().click();
    assert.equal(await page.locator('#answer-hint').isVisible(), true);
    assert.equal(await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('elp-quiz-mistakes-v1'))).length > 0), true);
    await page.locator('#empty-state').waitFor({ state: 'visible' });
    await page.locator('[data-mode="quiz"]').click();
    const correctWord = await page.locator('#word').textContent();
    await page.locator(`.quiz-option[data-answer="${correctWord}"]`).click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-events-v1')).at(-1).rating), 'easy');
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      const due = { word: 'fixtureword00', source: 'cet6', seen: 1, correct: 0, wrong: 1, skipped: 0, last: '2020-01-01', due: Date.now() - 1000, rating: 'hard' };
      localStorage.setItem('elp-progress-v1', JSON.stringify({ 'cet6:fixtureword00': due, 'cet6:fixtureword01': { ...due, word: 'fixtureword01', due: Date.now() + 86400000 } }));
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    await page.locator('[data-mode="review"]').click();
    assert.equal(await page.locator('#queue-count').textContent(), '1 / 1');
    assert.equal(await page.locator('#word').textContent(), 'fixtureword00');
    await page.locator('#reveal-button').click();
    await page.locator('[data-rating="easy"]').click();
    assert.equal(await page.locator('#empty-state').isVisible(), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-events-v1')).at(-1).mode), 'review');
    await page.locator('[data-mode="spelling"]').click();
    await page.keyboard.press('Shift+e');
    assert.equal(await page.locator('[data-spelling-scope="learned"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('#study-card').isVisible(), true);
    const earlierEnd = await page.evaluate(() => new Date(Date.now() - 120000).toLocaleString('sv-SE').slice(0, 16).replace(' ', 'T'));
    await page.locator('[data-datetime-target="spelling-learned-end"]').click();
    await page.locator('#loop-review-date').fill(earlierEnd.slice(0, 10));
    await page.locator('#loop-review-time').fill(earlierEnd.slice(11, 16));
    await page.locator('#loop-review-datetime-confirm').click();
    await page.keyboard.press('Shift+e');
    await page.keyboard.press('Shift+e');
    assert.equal(await page.locator('#spelling-learned-end').inputValue(), earlierEnd);
    assert.equal(await page.locator('#study-card').isVisible(), false);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
}
