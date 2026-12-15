const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
async function waitUntil(read, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await read()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail('Timed out waiting for Service Worker state');
}

test('v38 to working tree upgrade preserves records and vocabulary then opens offline', { timeout: 120000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const oldRevision = '73c3a74'; // Verified against the deployed shell on 2026-11-12, not a moving HEAD.
  let upgraded = false;
  const oldFiles = new Map();
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    try {
      if (!upgraded && !oldFiles.has(name)) oldFiles.set(name, execFileSync('git', ['show', `${oldRevision}:${name}`], { cwd: root, maxBuffer: 50000000, stdio: ['ignore', 'pipe', 'ignore'] }));
      const data = upgraded ? fs.readFileSync(file) : oldFiles.get(name);
      const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await waitUntil(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).active?.state === 'activated'));
    await page.locator('#reveal-button').click();
    await page.locator('[data-rating="mid"]').click();
    await page.locator('[data-direction="zh-en"]').click();
    await page.locator('#theme-toggle').click();
    await page.locator('#manage-private-library').click();
    await page.waitForFunction(() => !document.querySelector('#private-word-save').disabled);
    await page.locator('#private-word').fill('upgradetestprivateword');
    await page.locator('#private-meaning').fill('升级测试词');
    await page.locator('#private-word-save').click();
    await page.locator('#private-library-close').click();
    const before = await page.evaluate(async () => ({ local: { ...localStorage }, data: (await (await caches.open('elp-pwa-data-v1')).keys()).map(request => request.url) }));
    assert.ok(before.data.length > 0);
    assert.ok((await page.evaluate(() => caches.keys())).includes('elp-pwa-shell-v38'));
    upgraded = true;
    const worker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
    const newCache = worker.match(/const SHELL_CACHE_NAME = "([^"]+)"/)[1];
    await page.evaluate(() => { window.previousController = navigator.serviceWorker.controller; });
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await waitUntil(() => page.evaluate(async name => { const keys = await caches.keys(); const registration = await navigator.serviceWorker.getRegistration(); return keys.includes(name) && !keys.includes('elp-pwa-shell-v38') && registration.active?.state === 'activated' && navigator.serviceWorker.controller !== window.previousController; }, newCache));
    const cachedMarkup = await page.evaluate(async name => {
      const cache = await caches.open(name);
      const response = await cache.match('./');
      return response ? response.text() : JSON.stringify({ missing: true, caches: await caches.keys(), entries: (await cache.keys()).map(request => request.url) });
    }, newCache);
    assert.match(cachedMarkup, /type="module"/, 'new shell must contain module-based HTML');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    const after = await page.evaluate(async () => ({ local: { ...localStorage }, data: (await (await caches.open('elp-pwa-data-v1')).keys()).map(request => request.url) }));
    for (const key of ['elp-events-v1', 'elp-progress-v1', 'elp-private-words-v1']) assert.deepEqual(JSON.parse(after.local[key]), JSON.parse(before.local[key]), key);
    for (const key of ['elp-direction-v1', 'elp-theme-v1', 'elp-device-id-v1']) assert.equal(after.local[key], before.local[key], key);
    assert.ok(before.data.every(url => after.data.includes(url)));
    assert.equal(await page.locator('script[src="src/app.js"]').getAttribute('type'), 'module');
    const imports = [...fs.readFileSync(path.join(root, 'src', 'app.js'), 'utf8').matchAll(/from "\.\/([^\"]+\.mjs)"/g)].map(match => match[1]);
    for (const file of imports) assert.equal(await page.evaluate(async file => Boolean(await caches.match(`./src/${file}`)), file), true, file);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    assert.equal(await page.locator('#private-library-count').textContent(), '1');
    await page.locator('#reveal-button').click();
    assert.equal(await page.locator('#definition').isVisible(), true);
    await page.evaluate(() => caches.delete('elp-pwa-data-v1'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#load-status').textContent.includes('未加载'));
    assert.equal(await page.locator('#retry-load').isVisible(), true);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-private-words-v1')).length), 1);
    await context.setOffline(false);
    await page.locator('#retry-load').click();
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    assert.equal(await page.locator('#study-card').isVisible(), true);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('first visit caches base dictionaries downloaded before Service Worker control', { timeout: 60000 }, async () => {
  const root = path.resolve(__dirname, '..');
  let workerServed = false;
  const earlyData = new Set();
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    if (name.startsWith('data/')) {
      if (!workerServed) earlyData.add(name);
      const data = name.endsWith('.jsonl') ? '' : JSON.stringify(name.endsWith('-core.json') || name === 'data/entry.json' ? [{ word: 'firstvisitword', translations: [{ translation: '首次访问词条', type: 'n' }] }] : []);
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(data);
    }
    const send = () => {
      if (name === 'service-worker.js') workerServed = true;
      fs.readFile(file, (err, data) => err ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data));
    };
    if (name === 'service-worker.js') setTimeout(send, 1500);
    else send();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await waitUntil(() => page.evaluate(async () => Boolean(navigator.serviceWorker.controller) && (await navigator.serviceWorker.getRegistration()).active?.state === 'activated'));
    const baseFiles = ['data/cet6-core.json', 'data/postgrad-core.json', 'data/toefl-core.json', 'data/sat-core.json', 'data/entry.json'];
    for (const file of baseFiles) assert.equal(earlyData.has(file), true, `${file} must have loaded before the worker`);
    const cached = await page.evaluate(async () => (await (await caches.open('elp-pwa-data-v1')).keys()).map(request => new URL(request.url).pathname.slice(1)));
    for (const file of baseFiles) assert.equal(cached.includes(file), true, `${file} must be available offline on the first visit`);
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
    await page.locator('#reveal-button').click();
    assert.equal(await page.locator('#definition').isVisible(), true);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
