const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const words = Array.from({ length: 25 }, (_, index) => ({ word: `fixtureword${index}`, translations: [{ translation: `测试释义${index}`, type: 'n.' }] }));
const energetic = { word: 'energetic', translations: [{ translation: '精力充沛的', type: 'adj.' }] };
async function setup(t, { viewport = { width: 1280, height: 850 }, offline = false, failed = '', failedSupplement = '' } = {}) {
  const flags = { failed, failedSupplement, supplementWord: false };
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    if (name.startsWith('data/')) {
      res.setHeader('Content-Type', 'application/json');
      if (flags.failedSupplement && path.basename(name) === `dict-${flags.failedSupplement}.json`) return res.writeHead(503).end('[]');
      if (flags.supplementWord && path.basename(name) === 'dict-toefl.json') return res.end(JSON.stringify([{ word: 'supplementonly', translations: [{ translation: '仅补充词典包含', type: 'n.' }] }]));
      if (flags.failed && [flags.failed + '-core.json', flags.failed + '.json'].includes(path.basename(name))) return res.writeHead(503).end('[]');
      if (/cet6(-core)?\.json$/.test(name)) return res.end(JSON.stringify(words));
      if (/postgrad(-core)?\.json$/.test(name)) return res.end(JSON.stringify([energetic]));
      if (/toefl(-core)?\.json$/.test(name)) return res.end(JSON.stringify([energetic]));
      return res.end(name.endsWith('.jsonl') ? '' : name.includes('etymology') ? '{"entries":{}}' : '[]');
    }
    try {
      res.setHeader('Content-Type', { '.mjs': 'text/javascript', '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream');
      res.end(fs.readFileSync(file));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
  const context = await browser.newContext({ viewport, serviceWorkers: offline ? 'allow' : 'block', acceptDownloads: true });
  const page = await context.newPage(), errors = [], url = `http://127.0.0.1:${server.address().port}/`;
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); assert.deepEqual(errors, []); });
  await page.goto(url);
  await page.waitForFunction(() => !document.querySelector('#star-map-summary').textContent.includes('准备'));
  await page.waitForFunction(() => document.querySelector('#load-status').textContent.includes('已就绪') || document.querySelector('#load-status').textContent.includes('部分词库未加载'));
  for (const source of ['postgrad', 'toefl', 'sat']) await page.locator(`[data-library="${source}"]`).uncheck();
  return { page, context, url, flags };
}
async function record(page) {
  return page.evaluate(async () => { const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(); try { return await store.read(); } finally { store.close(); } });
}
async function backup(page) {
  return page.evaluate(async () => { const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(); try { return await store.backup(); } finally { store.close(); } });
}
async function waitText(page, selector, text) {
  await page.waitForFunction(({ selector, text }) => document.querySelector(selector).textContent.includes(text), { selector, text });
}
async function choose(page, spelling, source = 'postgrad') {
  await page.locator('#star-target-query').fill(spelling);
  const row = page.locator('.star-target-row').filter({ hasText: source === 'postgrad' ? '考研' : source === 'private' ? '自建' : 'TOEFL' });
  await row.locator('input').check();
}
const viewState = page => page.evaluate(() => ({ word: document.querySelector('#word').textContent, index: document.querySelector('#word-index').textContent, count: document.querySelector('#queue-count').textContent, definition: document.querySelector('#definition').classList.contains('is-revealed'), progress: localStorage.getItem('elp-progress-v1'), events: localStorage.getItem('elp-events-v1') }));

for (const width of [390, 1280]) test(`link creation, custom types, missing-word return and backup ${width}px`, { timeout: 90000 }, async t => {
  const { page } = await setup(t, { viewport: { width, height: 900 } });
  await page.locator('[data-library="private"]').check();
  await page.locator('#reveal-button').click();
  const before = await viewState(page);
  await page.locator('#create-star-link').click();
  await page.locator('#star-target-query').fill('energetic');
  assert.equal(await page.locator('.star-target-row').count(), 2);
  assert.match(await page.locator('#star-target-results').textContent(), /adj\. 精力充沛的/);
  await page.locator('#star-link-cancel').click();
  assert.deepEqual(await viewState(page), before);
  assert.equal((await record(page)).graph.links.length, 0);
  await page.locator('#create-star-link').click(); await choose(page, 'energetic');
  await page.locator('#star-link-type').selectOption('new'); await page.locator('#star-custom-type').fill('场景联想');
  await page.locator('#star-link-save').click(); await page.locator('#star-link-dialog').waitFor({ state: 'hidden' });
  const first = await record(page), firstBackup = await backup(page);
  assert.equal(first.graph.links.length, 1); assert.equal(first.graph.types.length, 3);
  assert.ok(first.graph.links[0].fromId.includes('postgrad') || first.graph.links[0].toId.includes('postgrad'));
  assert.deepEqual(await viewState(page), before);
  await page.locator('#create-star-link').click(); await choose(page, 'energetic');
  await page.locator('#star-link-type').selectOption(first.graph.links[0].typeId);
  await page.locator('#star-link-save').click(); await waitText(page, '#star-link-status', '已存在');
  assert.deepEqual(await record(page), first);
  // An attempted duplicate custom name cannot leave an unused type behind.
  await page.locator('#star-link-type').selectOption('new'); await page.locator('#star-custom-type').fill('场景联想');
  await page.locator('#star-link-save').click(); await waitText(page, '#star-link-status', '重复'); assert.deepEqual(await record(page), first);
  await page.locator('#star-target-query').fill('newlinkedword');
  await page.locator('#star-create-private').click(); await page.locator('#private-library-dialog').waitFor({ state: 'visible' });
  await page.locator('#private-library-close').click();
  assert.equal(await page.locator('#star-link-dialog').isVisible(), true); assert.deepEqual(await viewState(page), before);
  await page.locator('#star-create-private').click();
  await page.locator('#private-meaning').fill('新建目标词'); await page.locator('#private-type').fill('n.');
  await page.locator('#private-word-save').click(); await page.locator('#private-library-dialog').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#star-target-results input:checked').count(), 1);
  await page.locator('#star-link-type').selectOption('type:synonym'); await page.locator('#star-link-save').click();
  await page.locator('#star-link-dialog').waitFor({ state: 'hidden' });
  assert.equal((await record(page)).graph.links.length, 2); assert.deepEqual(await viewState(page), before);
  // Bounds are checked on the actual mobile dialog, not just the outer document.
  await page.locator('#create-star-link').click(); await choose(page, 'energetic');
  assert.ok(await page.locator('#star-link-dialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (process.env.STAR_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.STAR_SCREENSHOT_DIR, `star-link-${width}.png`), fullPage: false });
  await page.locator('#star-link-cancel').click();
  await page.reload(); await waitText(page, '#load-status', '词库已就绪');
  assert.equal((await record(page)).graph.links.length, 2);
  await page.locator('.star-data-panel summary').click();
  const download = page.waitForEvent('download'); await page.locator('#export-star-map').click();
  const exported = JSON.parse(fs.readFileSync(await (await download).path(), 'utf8'));
  const { validateStarBackup } = await import('../src/star-map-store.mjs'); validateStarBackup(exported);
  const protectedRecord = await record(page), damaged = structuredClone(exported); damaged.record.graph.links = [];
  await page.locator('#star-map-file').setInputFiles({ name: 'damaged.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(damaged)) });
  await waitText(page, '#star-backup-status', '不一致'); assert.deepEqual(await record(page), protectedRecord);
  page.once('dialog', dialog => dialog.accept()); const safetyDownload = page.waitForEvent('download');
  await page.locator('#star-map-file').setInputFiles({ name: 'first.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(firstBackup)) });
  await safetyDownload; await waitText(page, '#star-backup-status', '已恢复');
  assert.equal((await record(page)).graph.links.length, 1); assert.notEqual((await record(page)).headRevisionId, firstBackup.record.headRevisionId);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-private-words-v1'))[0].word), 'newlinkedword');
  validateStarBackup(await backup(page));
});

test('unavailable vocabulary is not reported as an absent word; retry preserves the card', { timeout: 60000 }, async t => {
  const { page, flags } = await setup(t, { failed: 'toefl' });
  const before = await viewState(page); await page.locator('#create-star-link').click();
  await page.locator('#star-target-query').fill('absentword');
  assert.match(await page.locator('#star-search-status').textContent(), /查询尚不完整.*TOEFL/);
  assert.equal(await page.locator('#star-create-private').isVisible(), false);
  flags.failed = ''; await page.locator('#star-retry-libraries').click();
  await page.locator('#star-create-private').waitFor({ state: 'visible' });
  await page.locator('#star-link-cancel').click(); assert.deepEqual(await viewState(page), before);
});

test('unrevealed spelling and Chinese-to-English cards cannot leak answers via linking', { timeout: 60000 }, async t => {
  const { page } = await setup(t);
  await page.locator('[data-direction="zh-en"]').click(); await page.locator('#create-star-link').click();
  assert.equal(await page.locator('#star-link-dialog').isVisible(), false); assert.match(await page.locator('#star-card-status').textContent(), /先揭晓/);
  await page.locator('#reveal-button').click(); await page.locator('#create-star-link').click();
  await page.locator('#star-link-dialog').waitFor({ state: 'visible' }); await page.locator('#star-link-cancel').click();
  await page.locator('[data-mode="spelling"]').click(); await page.locator('#create-star-link').click();
  assert.equal(await page.locator('#star-link-dialog').isVisible(), false); assert.match(await page.locator('#star-card-status').textContent(), /先完成拼写/);
  await page.locator('#spelling-input').fill('partialattempt');
  const priorEvents = await page.evaluate(() => localStorage.getItem('elp-events-v1'));
  await page.locator('#create-star-link').click(); assert.equal(await page.locator('#spelling-input').inputValue(), 'partialattempt');
  assert.equal(await page.evaluate(() => localStorage.getItem('elp-events-v1')), priorEvents);
  await page.locator('#spelling-reveal').click(); await page.locator('#create-star-link').click();
  await page.locator('#star-link-dialog').waitFor({ state: 'visible' });
  // Global learning shortcuts must not fire while a dialog owns the keyboard.
  const recordedEvents = await page.evaluate(() => localStorage.getItem('elp-events-v1'));
  await page.locator('#star-target-query').press('Alt');
  assert.equal(await page.evaluate(() => localStorage.getItem('elp-events-v1')), recordedEvents);
  await page.locator('#star-link-cancel').click();
});

test('star modules and linking remain available after a cached offline restart', { timeout: 90000 }, async t => {
  const { page, context } = await setup(t, { offline: true });
  await page.evaluate(() => navigator.serviceWorker.ready); await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller); await waitText(page, '#load-status', '词库已就绪');
  const cached = await page.evaluate(async () => { const names = await caches.keys(); const shell = await caches.open(names.find(name => name.startsWith('elp-pwa-shell-'))); return Promise.all(['src/star-map.mjs', 'src/star-map-store.mjs', 'src/star-link-ui.mjs'].map(file => shell.match(new URL(file, location.href).href).then(Boolean))); });
  assert.deepEqual(cached, [true, true, true]);
  await context.setOffline(true); await page.reload(); await waitText(page, '#load-status', '词库已就绪');
  for (const source of ['postgrad', 'toefl', 'sat']) await page.locator(`[data-library="${source}"]`).uncheck();
  await page.locator('#create-star-link').click(); await choose(page, 'energetic'); await page.locator('#star-link-save').click();
  await page.locator('#star-link-dialog').waitFor({ state: 'hidden' }); assert.equal((await record(page)).graph.links.length, 1);
  await page.reload(); await waitText(page, '#load-status', '词库已就绪'); assert.equal((await record(page)).graph.links.length, 1);
});

test('private spelling migration rolls back failed writes and recovers interrupted commits', { timeout: 90000 }, async t => {
  const { page } = await setup(t);
  await page.evaluate(async energetic => {
    const { normalizePrivateWord } = await import('./src/private-words.mjs');
    const { addStarLink } = await import('./src/star-map.mjs');
    const old = normalizePrivateWord({ word: 'privatealpha', meaning: '原词释义', createdAt: 1, updatedAt: 1 });
    const store = await (await import('./src/star-map-store.mjs')).openStarMapStore();
    const current = await store.read();
    await store.commit(current.headRevisionId, graph => addStarLink(graph, { ...old, source: 'private' }, { ...energetic, source: 'toefl' }, 'type:synonym', 'link:stable-private'));
    localStorage.setItem('elp-private-words-v1', JSON.stringify([old])); store.close();
  }, energetic);
  await page.reload(); await waitText(page, '#load-status', '词库已就绪');
  await page.locator('#manage-private-library').click(); await page.locator('[data-private-edit="privatealpha"]').click();
  const original = await record(page), originalPrivate = await page.evaluate(() => localStorage.getItem('elp-private-words-v1'));
  for (const fault of ['storage', 'idb']) {
    await page.locator('#private-word').fill('renamedword');
    await page.evaluate(fault => {
      window.originalStorageSetItem = Storage.prototype.setItem; window.originalIDBPut = IDBObjectStore.prototype.put;
      let failed = false;
      if (fault === 'storage') Storage.prototype.setItem = function (key, value) {
        if (!failed && key === 'elp-private-words-v1') { failed = true; throw Error('fault-storage'); }
        return window.originalStorageSetItem.call(this, key, value);
      };
      else IDBObjectStore.prototype.put = function (...args) {
        if (!failed && this.name === 'graphs') { failed = true; throw Error('fault-idb'); }
        return window.originalIDBPut.apply(this, args);
      };
    }, fault);
    page.once('dialog', dialog => dialog.accept()); await page.locator('#private-word-save').click();
    await waitText(page, '#private-word-status', `fault-${fault}`);
    assert.deepEqual(await record(page), original); assert.equal(await page.evaluate(() => localStorage.getItem('elp-private-words-v1')), originalPrivate);
    assert.equal(await page.evaluate(() => localStorage.getItem('elp-star-private-journal-v1')), null);
    await page.evaluate(() => { Storage.prototype.setItem = window.originalStorageSetItem; IDBObjectStore.prototype.put = window.originalIDBPut; });
  }
  page.once('dialog', dialog => dialog.accept()); await page.locator('#private-word-save').click(); await waitText(page, '#private-word-status', '已保存');
  const renamed = await record(page), link = renamed.graph.links.find(link => link.id === 'link:stable-private');
  assert.ok([link.fromId, link.toId].includes('entry:private:renamedword'));
  assert.equal(link.typeId, 'type:synonym'); assert.equal(renamed.graph.groups.find(group => group.key === 'privatealpha').id, 'group:privatealpha');
  await page.locator('#private-library-close').click();
  // Crash before IDB commit: mirror was written, but the revision is absent, so roll back.
  const before = await page.evaluate(() => localStorage.getItem('elp-private-words-v1'));
  const after = JSON.stringify([{ ...JSON.parse(before)[0], word: 'uncommittedword' }]);
  await page.evaluate(({ before, after }) => { localStorage.setItem('elp-star-private-journal-v1', JSON.stringify({ version: 1, revisionId: 'not-committed', before, after })); localStorage.setItem('elp-private-words-v1', after); }, { before, after });
  await page.reload(); await waitText(page, '#load-status', '词库已就绪');
  assert.equal(await page.evaluate(() => localStorage.getItem('elp-private-words-v1')), before);
  assert.equal(await page.evaluate(() => localStorage.getItem('elp-star-private-journal-v1')), null);
  // Crash after IDB commit: the original local mirror is completed from the journal.
  await page.evaluate(async before => {
    const replacement = { ...JSON.parse(before)[0], word: 'recoveredword' }, after = JSON.stringify([replacement]);
    const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(), current = await store.read();
    const { renamePrivateStarEntry } = await import('./src/star-map.mjs');
    const next = await store.commit(current.headRevisionId, graph => renamePrivateStarEntry(graph, 'renamedword', replacement));
    localStorage.setItem('elp-star-private-journal-v1', JSON.stringify({ version: 1, revisionId: next.headRevisionId, before, after })); store.close();
  }, before);
  await page.reload(); await waitText(page, '#load-status', '词库已就绪');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-private-words-v1'))[0].word), 'recoveredword');
  assert.equal(await page.evaluate(() => localStorage.getItem('elp-star-private-journal-v1')), null);
  assert.ok((await record(page)).graph.links.some(link => link.id === 'link:stable-private' && [link.fromId, link.toId].includes('entry:private:recoveredword')));
  (await import('../src/star-map-store.mjs')).validateStarBackup(await backup(page));
});

test('a stale tab cannot overwrite a newer graph or restore conflicting history IDs', { timeout: 60000 }, async t => {
  const { page, context, url } = await setup(t), second = await context.newPage();
  await second.goto(url); await waitText(second, '#load-status', '词库已就绪');
  const old = await record(second);
  await page.evaluate(async () => {
    const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(), current = await store.read();
    const { addStarType } = await import('./src/star-map.mjs');
    await store.commit(current.headRevisionId, graph => addStarType(graph, '页面一新增', 'type:first-tab')); store.close();
  });
  const message = await second.evaluate(async oldHead => {
    const store = await (await import('./src/star-map-store.mjs')).openStarMapStore();
    try { const { addStarType } = await import('./src/star-map.mjs'); await store.commit(oldHead, graph => addStarType(graph, '过期页面新增', 'type:stale')); }
    catch (error) { return error.message; } finally { store.close(); }
  }, old.headRevisionId);
  assert.match(message, /其他页面更新/);
  const saved = await record(page); assert.ok(saved.graph.types.some(type => type.id === 'type:first-tab')); assert.ok(!saved.graph.types.some(type => type.id === 'type:stale'));
  const payload = await backup(page); payload.history[0].createdAt += 1;
  const rejected = await page.evaluate(async ({ payload, head }) => {
    const store = await (await import('./src/star-map-store.mjs')).openStarMapStore();
    try { await store.restore(head, payload); return ''; } catch (error) { return error.message; } finally { store.close(); }
  }, { payload, head: saved.headRevisionId });
  assert.match(rejected, /相同历史编号/); assert.deepEqual(await record(page), saved);
  // Even if no graph revision changes, a stale vocabulary cache cannot create ghost links.
  await second.evaluate(() => localStorage.setItem('elp-private-words-v1', '[]'));
  await page.locator('#create-star-link').click();
  assert.equal(await page.locator('#star-link-dialog').isVisible(), false);
  assert.match(await page.locator('#star-card-status').textContent(), /自建词库已在其他页面更新/);
  assert.deepEqual(await record(page), saved);
});

test('quiz advancement pauses for linking and resumes when the dialog closes', { timeout: 60000 }, async t => {
  const { page } = await setup(t);
  await page.locator('[data-mode="quiz"]').click();
  const word = await page.locator('#word').textContent();
  await page.locator(`[data-answer="${word}"]`).click();
  await page.locator('#create-star-link').click(); await page.locator('#star-link-dialog').waitFor({ state: 'visible' });
  await page.waitForTimeout(1100);
  assert.equal(await page.locator('#word').textContent(), word);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-events-v1')).length), 1);
  await page.locator('#star-link-cancel').click();
  await page.waitForFunction(word => document.querySelector('#word').textContent !== word, word);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('elp-events-v1')).length), 1);
});

test('legacy learning imports and clearing records preserve the independent graph', { timeout: 60000 }, async t => {
  const { page } = await setup(t);
  await page.locator('#create-star-link').click(); await choose(page, 'energetic'); await page.locator('#star-link-save').click();
  await page.locator('#star-link-dialog').waitFor({ state: 'hidden' });
  const saved = await record(page);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#learning-data-file').setInputFiles({ name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'elp-learning-data', version: 1, records: { progress: {}, events: [] } })) });
  await waitText(page, '#data-backup-status', '已导入'); assert.deepEqual(await record(page), saved);
  page.once('dialog', dialog => dialog.accept()); await page.locator('#clear-learning-data').click();
  await waitText(page, '#data-backup-status', '已清空'); assert.deepEqual(await record(page), saved);
});

test('missing supplemental vocabulary blocks false absence until the index is retried', { timeout: 60000 }, async t => {
  const { page, flags } = await setup(t, { failedSupplement: 'toefl' });
  // The initial ready message can describe core data only; wait for the deferred supplement attempt.
  await page.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
  await page.locator('#create-star-link').click(); await page.locator('#star-target-query').fill('supplementonly');
  assert.match(await page.locator('#star-search-status').textContent(), /补充词条索引尚未就绪.*TOEFL/);
  assert.equal(await page.locator('#star-create-private').isVisible(), false);
  flags.failedSupplement = ''; flags.supplementWord = true;
  await page.locator('#star-retry-libraries').click();
  await page.locator('.star-target-row').waitFor({ state: 'visible' });
  assert.match(await page.locator('#star-target-results').textContent(), /仅补充词典包含/);
  assert.equal(await page.locator('#star-create-private').isVisible(), false);
  await page.locator('.star-target-row input').check(); await page.locator('#star-link-save').click();
  await page.locator('#star-link-dialog').waitFor({ state: 'hidden' }); assert.equal((await record(page)).graph.links.length, 1);
});
