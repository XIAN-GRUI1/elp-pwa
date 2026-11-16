const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

test('private library create, edit, duplicate checks, batch files and export', { timeout: 90000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html');
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => err ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream' }).end(data));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/data/**', route => {
      if (route.request().url().endsWith('cet6-core.json')) return route.fulfill({ json: [{ word: 'builtinword', translations: [{ translation: '内置词', type: 'n' }] }] });
      if (route.request().url().endsWith('.jsonl')) return route.fulfill({ body: '' });
      return route.fulfill({ json: [] });
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    await page.locator('#manage-private-library').click();
    await page.waitForFunction(() => !document.querySelector('#private-word-save').disabled);
    await page.locator('#private-word').fill('privatealpha');
    await page.locator('#private-meaning').fill('初始释义');
    await page.locator('#private-word-save').click();
    await page.waitForFunction(() => document.querySelector('#private-word-status').textContent.includes('已保存'));
    assert.match(await page.locator('#private-word-status').textContent(), /已保存/);
    for (const [word, status] of [['PRIVATEALPHA', /已存在/], ['builtinword', /内置词库/]]) {
      await page.locator('#private-word').fill(word);
      await page.locator('#private-meaning').fill('重复');
      await page.locator('#private-word-save').click();
      assert.match(await page.locator('#private-word-status').textContent(), status);
    }
    await page.locator('[data-private-edit="privatealpha"]').click();
    await page.locator('#private-meaning').fill('修改后的释义');
    await page.locator('#private-word-save').click();
    await page.waitForFunction(() => document.querySelector('#private-word-list').textContent.includes('修改后的释义'));
    assert.match(await page.locator('#private-word-list').textContent(), /修改后的释义/);
    await page.locator('[data-private-tab="batch"]').click();
    for (const [name, content] of [['test.csv', 'word,meaning\nprivatecsv,"逗号,释义"\nbuiltinword,跳过\nprivatecsv,重复'], ['test.tsv', 'word\tmeaning\nprivatetsv\t表格词条'], ['test.json', JSON.stringify([{ word: 'privatejson', meaning: 'JSON词条' }])]]) {
      await page.locator('#private-import-file').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
      await page.waitForFunction(() => !document.querySelector('#private-import-commit').disabled);
      if (name.endsWith('.csv')) assert.match(await page.locator('#private-import-preview').textContent(), /2 行需修正/);
      await page.locator('#private-import-commit').click();
      await page.waitForFunction(() => document.querySelector('#private-import-preview').textContent.includes('已完成：新增 1 个'));
      assert.match(await page.locator('#private-import-preview').textContent(), /已完成：新增 1 个/);
    }
    await page.locator('#private-import-file').setInputFiles({ name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from('word,meaning\nx,"unclosed') });
    await page.waitForFunction(() => document.querySelector('#private-import-preview').textContent.includes('引号'));
    assert.equal(await page.locator('#private-import-commit').isDisabled(), true);
    await page.locator('#private-library-close').click();
    await page.locator('[data-direction="random"]').click();
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#export-learning-data').click();
    const download = await downloadPromise;
    const payload = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.equal(payload.version, 3);
    assert.equal(payload.records.starMap.format, "elp-star-map-backup");
    assert.equal(payload.records.privateWords.length, 4);
    assert.equal(payload.settings.direction, 'random');
    assert.match(payload.metadata.backupId, /^backup-/);
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    assert.equal(await page.locator('#private-library-count').textContent(), '4');
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
