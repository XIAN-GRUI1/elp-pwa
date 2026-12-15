const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

test('redirected shell pages open under Service Worker control online and offline', { timeout: 90000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const oldRevision = '2c1566c';
  const oldFiles = new Map();
  let upgraded = false;
  const server = http.createServer((req, res) => {
    let name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html';
    if (['star-map.html', 'three-preview.html'].includes(name)) return res.writeHead(308, { Location: '/' + name.slice(0, -5) }).end();
    if (['star-map', 'three-preview'].includes(name)) name += '.html';
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream';
    if (!upgraded) {
      try {
        if (!oldFiles.has(name)) oldFiles.set(name, execFileSync('git', ['show', `${oldRevision}:${name}`], { cwd: root, maxBuffer: 50000000, stdio: ['ignore', 'pipe', 'ignore'] }));
        return res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(oldFiles.get(name));
      } catch { return res.writeHead(404).end(); }
    }
    fs.readFile(file, (err, data) => err ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(data));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
    const context = await browser.newContext();
    const page = await context.newPage();
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(base + '/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    await page.evaluate(async () => {
      localStorage.setItem('pwa-upgrade-marker', 'preserved');
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('pwa-upgrade-test', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('records').put('preserved', 'marker');
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
      window.previousController = navigator.serviceWorker.controller;
    });
    const brokenPage = await context.newPage();
    await assert.rejects(brokenPage.goto(base + '/star-map.html'), /ERR_FAILED/);
    await brokenPage.close();
    upgraded = true;
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.waitForFunction(() => navigator.serviceWorker.controller && navigator.serviceWorker.controller !== window.previousController);
    assert.equal(await page.evaluate(() => localStorage.getItem('pwa-upgrade-marker')), 'preserved');
    assert.equal(await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('pwa-upgrade-test');
      open.onsuccess = () => {
        const db = open.result, request = db.transaction('records').objectStore('records').get('marker');
        request.onsuccess = () => { db.close(); resolve(request.result); };
        request.onerror = () => reject(request.error);
      };
      open.onerror = () => reject(open.error);
    })), 'preserved');
    const cached = await page.evaluate(async () => {
      const response = await caches.match('./star-map.html');
      return { redirected: response.redirected, url: response.url };
    });
    assert.equal(cached.redirected, true);
    assert.ok(cached.url.endsWith('/star-map'));
    for (const offline of [false, true]) {
      await context.setOffline(offline);
      for (const [url, title] of [['/star-map.html', 'ELP | 单词星网'], ['/star-map', 'ELP | 单词星网'], ['/three-preview.html', 'ELP | 三维环境预览'], ['/three-preview', 'ELP | 三维环境预览']]) {
        const response = await page.goto(base + url, { waitUntil: 'domcontentloaded' });
        assert.equal(response.status(), 200, `${url}, offline=${offline}`);
        assert.equal(await page.title(), title, `${url}, offline=${offline}`);
      }
    }
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
