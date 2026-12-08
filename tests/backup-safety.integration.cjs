const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

test('backup import, merge, write failures and interrupted recovery', { timeout: 90000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html');
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => err ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }[path.extname(file)] || 'application/octet-stream' }).end(data));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route('**/data/**', route => route.fulfill({ json: [] }));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    await page.evaluate(() => localStorage.setItem('elp-private-words-v1', JSON.stringify([{ word: 'existing', translations: [{ translation: '原词', type: '' }] }])));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    const before = await page.evaluate(() => localStorage.getItem('elp-private-words-v1'));
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      window.originalStorageSetItem = original;
      let failed = false;
      Storage.prototype.setItem = function (key, value) {
        if (!failed && key === 'elp-backup-lineage-v1') { failed = true; throw new Error('injected write failure'); }
        return original.call(this, key, value);
      };
    });
    page.once('dialog', dialog => dialog.accept());
    const payload = { format: 'elp-learning-data', version: 2, records: { privateWords: [], progress: {}, events: [], quizMistakes: {} } };
    await page.locator('#learning-data-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
    await page.waitForFunction(() => document.querySelector('#data-backup-status').textContent.includes('failure'));
    assert.equal(await page.evaluate(() => localStorage.getItem('elp-private-words-v1')), before);
    await page.evaluate(() => { Storage.prototype.setItem = window.originalStorageSetItem; });
    const exportPromise = page.waitForEvent('download');
    await page.locator('#export-learning-data').click();
    const exported = JSON.parse(fs.readFileSync(await (await exportPromise).path(), 'utf8'));
    assert.deepEqual(exported.records.privateWords.map(word => word.word), ['existing']);
    for (const failKey of ['elp-restore-journal-v1', 'elp-private-words-v1', 'elp-progress-v1', 'elp-events-v1', 'elp-quiz-mistakes-v1', 'elp-backup-lineage-v1', 'elp-daily-target-v1', 'elp-direction-v1', 'elp-direction-ratio-v1', 'elp-theme-v1', 'elp-library-weights-v1', 'elp-library-custom-weights-v1']) {
      const snapshot = await page.evaluate(() => ({ ...localStorage }));
      await page.evaluate(failKey => {
        let failed = false;
        Storage.prototype.setItem = function (key, value) {
          if (!failed && key === failKey) { failed = true; throw new Error(`injected failure at ${failKey}`); }
          return window.originalStorageSetItem.call(this, key, value);
        };
      }, failKey);
      page.once('dialog', dialog => dialog.accept());
      await page.locator('#learning-data-file').setInputFiles({ name: 'fault.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
      await page.waitForFunction(key => document.querySelector('#data-backup-status').textContent.includes(key), failKey);
      assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), snapshot, failKey);
      await page.evaluate(() => { Storage.prototype.setItem = window.originalStorageSetItem; });
    }
    await page.evaluate(previous => {
      localStorage.setItem('elp-restore-journal-v1', JSON.stringify([['elp-private-words-v1', previous]]));
      localStorage.setItem('elp-private-words-v1', '[]');
    }, before);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    assert.equal(await page.evaluate(() => localStorage.getItem('elp-private-words-v1')), before);
    assert.equal(await page.evaluate(() => localStorage.getItem('elp-restore-journal-v1')), null);
    const protectedStorage = await page.evaluate(() => ({ ...localStorage }));
    for (const content of ['{broken', JSON.stringify({ format: 'elp-learning-data', version: 2, records: { progress: [], events: [] } })]) {
      const oldStatus = await page.locator('#data-backup-status').textContent();
      await page.locator('#learning-data-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(content) });
      await page.waitForFunction(previous => document.querySelector('#data-backup-status').textContent !== previous, oldStatus);
      assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), protectedStorage);
    }
    page.once('dialog', dialog => dialog.dismiss());
    await page.locator('#learning-data-file').setInputFiles({ name: 'cancel.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'elp-learning-data', version: 2, records: { progress: {}, events: [], privateWords: [] } })) });
    await page.waitForTimeout(100);
    assert.deepEqual(await page.evaluate(() => ({ ...localStorage })), protectedStorage);
    page.once('dialog', dialog => dialog.accept());
    const legacy = { format: 'elp-learning-data', version: 1, records: { progress: { legacyword: { seen: 5, correct: 4, wrong: 1 } }, events: [] } };
    await page.locator('#learning-data-file').setInputFiles({ name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(legacy)) });
    await page.waitForFunction(() => document.querySelector('#data-backup-status').textContent.includes('已导入'));
    assert.equal(await page.evaluate(() => localStorage.getItem('elp-private-words-v1')), before);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-progress-v1'))['_legacy:legacyword'].seen), 5);
    const oldAggregate = { ...legacy, settings: { direction: 'zh-en' }, records: { ...legacy.records, progress: { legacyword: { seen: 8, correct: 6, wrong: 2 } } } };
    for (let repeat = 0; repeat < 2; repeat++) {
      await page.locator('#merge-learning-data-file').setInputFiles({ name: 'old-summary.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(oldAggregate)) });
      await page.locator('#merge-dialog').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#merge-preview-legacy').textContent(), '1');
      await page.locator('#merge-confirm').click();
      await page.locator('#merge-dialog').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-progress-v1'))['_legacy:legacyword'].seen), 8);
      assert.equal(await page.evaluate(() => localStorage.getItem('elp-direction-v1')), 'en-zh');
    }
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#learning-data-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
    await page.waitForFunction(() => localStorage.getItem('elp-private-words-v1') === '[]' && !document.body.inert);
    assert.equal(await page.evaluate(() => localStorage.getItem('elp-restore-journal-v1')), null);
    await page.locator('#merge-learning-data-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
    await page.locator('#merge-dialog').waitFor({ state: 'visible' });
    const mergeBefore = await page.evaluate(() => ({ ...localStorage }));
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      let failed = false;
      Storage.prototype.setItem = function (key, value) {
        if (!failed && key === 'elp-backup-lineage-v1') { failed = true; throw new Error('injected merge failure'); }
        return original.call(this, key, value);
      };
    });
    await page.locator('#merge-confirm').click();
    await page.waitForFunction(() => document.querySelector('#data-backup-status').textContent.includes('merge failure'));
    const mergeAfter = await page.evaluate(() => ({ ...localStorage }));
    assert.deepEqual(mergeAfter, mergeBefore);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    await page.evaluate(previous => localStorage.setItem('elp-private-words-v1', previous), before);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      let failed = false;
      Storage.prototype.setItem = function (key, value) {
        if (key === 'elp-backup-lineage-v1') { failed = true; throw new Error('injected write failure'); }
        if (failed && key === 'elp-private-words-v1') throw new Error('injected rollback failure');
        return original.call(this, key, value);
      };
    });
    page.on('dialog', dialog => dialog.accept());
    await page.locator('#learning-data-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(payload)) });
    await page.waitForFunction(() => document.body.inert && document.querySelector("#data-backup-status").textContent.includes("恢复未完成"));
    assert.notEqual(await page.evaluate(() => localStorage.getItem('elp-restore-journal-v1')), null);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    assert.equal(await page.evaluate(() => localStorage.getItem('elp-private-words-v1')), before);
    assert.equal(await page.evaluate(() => localStorage.getItem('elp-restore-journal-v1')), null);
    const event = { eventId: 'test-event', timestamp: 1700000000000, word: 'fixtureword', source: 'cet6', rating: 'easy', mode: 'learn', localDay: '2023-11-15', timezoneOffsetMinutes: 480, deviceId: 'test-device' };
    const withEvent = { ...payload, records: { ...payload.records, events: [event] } };
    await page.locator('#learning-data-file').setInputFiles({ name: 'first.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(withEvent)) });
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('elp-events-v1') || '[]').length === 1 && !document.body.inert);
    const conflict = { ...event, rating: 'hard' };
    const incoming = { ...payload, records: { ...payload.records, events: [event, conflict] } };
    await page.locator('#merge-learning-data-file').setInputFiles({ name: 'merge.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(incoming)) });
    await page.locator('#merge-dialog').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#merge-preview-duplicates').textContent(), '1');
    assert.equal(await page.locator('#merge-preview-id-conflicts').textContent(), '1');
    await page.locator('#merge-confirm').click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('elp-events-v1') || '[]').length === 2);
    assert.equal(await page.evaluate(() => localStorage.getItem('elp-restore-journal-v1')), null);
    const roundTripDownload = page.waitForEvent('download');
    await page.locator('#export-learning-data').click();
    const roundTrip = JSON.parse(fs.readFileSync(await (await roundTripDownload).path(), 'utf8'));
    assert.equal(roundTrip.records.events.length, 2);
    await page.locator('#learning-data-file').setInputFiles({ name: 'round-trip.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(roundTrip)) });
    await page.waitForFunction(() => document.querySelector('#data-backup-status').textContent.includes('已导入'));
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-events-v1'))), roundTrip.records.events);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-progress-v1'))), roundTrip.records.progress);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
