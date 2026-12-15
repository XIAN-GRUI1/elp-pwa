const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const fixtures = {
  cet6: [{ word: 'vigorous', translations: [{ translation: '精力充沛的', type: 'adj.' }] }, { word: 'vital', translations: [{ translation: '充满活力的', type: 'adj.' }] }],
  postgrad: [{ word: 'vigorous', translations: [{ translation: '强有力的', type: 'adj.' }] }],
  toefl: [{ word: 'energetic', translations: [{ translation: '有活力的', type: 'adj.' }] }],
  sat: [{ word: 'quiet', translations: [{ translation: '安静的', type: 'adj.' }] }], entry: []
};
async function setup(t, { width = 1440, offline = false, prefix = '', failed = '', legacy = false } = {}) {
  const flags = { failed };
  const server = http.createServer((req, res) => {
    let name = decodeURIComponent(new URL(req.url, 'http://local').pathname).replace(/^\/+/, '');
    if (prefix) { if (!name.startsWith(prefix)) return res.writeHead(404).end(); name = name.slice(prefix.length); }
    if (!name) name = 'index.html'; if (name === 'star-map') name = 'star-map.html';
    if (name.startsWith('data/')) {
      res.setHeader('Content-Type', 'application/json');
      const match = name.match(/(?:dict-)?(cet6|postgrad|toefl|sat|entry)(?:-core)?\.json$/);
      if (flags.failed && name.includes(flags.failed)) return res.writeHead(503).end('[]');
      if (name.endsWith('.jsonl')) return res.end('');
      if (name.includes('etymology')) return res.end('{"entries":{}}');
      return res.end(JSON.stringify(name.includes('dict-') ? [] : fixtures[match?.[1]] || []));
    }
    const file = path.resolve(root, name); if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    try { res.setHeader('Content-Type', { '.mjs': 'text/javascript', '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream'); res.end(fs.readFileSync(file)); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width, height: 960 }, hasTouch: width < 500, serviceWorkers: offline ? 'allow' : 'block' });
  const page = await context.newPage(), errors = [], url = `http://127.0.0.1:${server.address().port}/${prefix}`;
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); assert.deepEqual(errors, []); });
  if (legacy) {
    await page.goto(url + 'icon.svg');
    await page.evaluate(async () => {
      const model = await import('./src/star-map.mjs');
      const graph = model.addStarLink(model.createStarMap(), { source: 'cet6', word: 'vigorous' }, { source: 'toefl', word: 'energetic' }, 'type:synonym', 'link:legacy');
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('elp-star-map', 1);
        request.onupgradeneeded = () => { request.result.createObjectStore('graphs'); request.result.createObjectStore('revisions', { keyPath: 'id' }); };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result, tx = db.transaction(['graphs', 'revisions'], 'readwrite');
          tx.objectStore('graphs').put({ format: 'elp-star-map-state', version: 1, graphId: 'legacy-root', headRevisionId: 'legacy-root', graph }, 'main');
          tx.objectStore('revisions').add({ id: 'legacy-root', graphId: 'legacy-root', parents: [], checkpoint: graph });
          tx.oncomplete = () => { db.close(); resolve(); }; tx.onabort = () => reject(tx.error);
        };
      });
    });
  }
  await page.goto(url + 'star-map.html?view=flat');
  await page.waitForFunction(() => !document.querySelector('#network-status').textContent.includes('正在打开'));
  if (!failed) await page.waitForFunction(() => document.querySelector('#library-status').textContent.includes('全部词库'));
  return { page, context, url, flags };
}
async function openStageMenu(page) {
  if (!(await page.locator('.stage-menu').evaluate(el => el.open))) await page.locator('.stage-menu summary').click();
}
async function openDrawer(page, name) {
  if (!(await page.evaluate(n => document.body.classList.contains(`${n}-open`), name))) await page.locator(`#${name}-toggle`).click();
}
async function closeDrawers(page) {
  for (const name of ['sidebar', 'inspector', 'header']) {
    if (await page.evaluate(n => document.body.classList.contains(`${n}-open`), name)) await page.locator(`#${name}-toggle`).click();
  }
  if (await page.locator('.stage-menu').evaluate(el => el.open)) await page.locator('.stage-menu summary').click();
}
async function seed(page) {
  await page.evaluate(async () => {
    const model = await import('./src/star-map.mjs'), store = await (await import('./src/star-map-store.mjs')).openStarMapStore();
    let graph = model.createStarMap();
    const a = { source: 'cet6', word: 'vigorous', translations: [{ translation: '精力充沛的', type: 'adj.' }] }, b = { source: 'toefl', word: 'energetic', translations: [{ translation: '有活力的', type: 'adj.' }] }, c = { source: 'sat', word: 'quiet', translations: [{ translation: '安静的', type: 'adj.' }] };
    graph = model.addStarLink(graph, a, b, 'type:synonym', 'link:one');
    graph = model.addStarLink(graph, { ...a, source: 'postgrad' }, b, 'type:synonym', 'link:two');
    graph = model.addStarLink(graph, a, b, 'type:antonym', 'link:three');
    graph = model.addStarLink(graph, b, c, 'type:antonym', 'link:four');
    const record = await store.read(); await store.commit(record.headRevisionId, () => graph); store.close();
  });
  await openStageMenu(page);
  await page.locator('#refresh-network').click(); await waitText(page, '#group-count', '3');
  await closeDrawers(page);
}
async function read(page) {
  return page.evaluate(async () => { const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(); try { return await store.read(); } finally { store.close(); } });
}
async function waitText(page, selector, value) { await page.waitForFunction(({ selector, value }) => document.querySelector(selector).textContent.includes(value), { selector, value }); }
const slots = page => page.locator('.network-node').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [node.dataset.groupId, node.getAttribute('transform')])));
async function chooseEndpoint(page, side, word, source) {
  await page.locator(`#${side}-query`).fill(word);
  await page.locator(`#${side}-results input[value="${source}:${word}"]`).check();
}

test('empty map creates concrete links, filters only lines, stable layout and precise group members', { timeout: 60000 }, async t => {
  const { page } = await setup(t);
  assert.equal(await page.locator('#network-empty').isVisible(), true);
  await page.locator('#empty-create').click();
  await chooseEndpoint(page, 'from', 'vigorous', 'cet6'); await chooseEndpoint(page, 'to', 'energetic', 'toefl');
  await page.locator('#save-network-link').click(); await page.locator('#network-link-dialog').waitFor({ state: 'hidden' });
  assert.equal((await read(page)).graph.links.length, 1); assert.equal((await read(page)).graph.entries.length, 3);
  await seed(page); const original = await slots(page);
  assert.equal(await page.locator('.network-edge').count(), 2);
  const line = page.locator('.network-edge').filter({ has: page.locator('.edge-count') });
  await line.focus(); await line.press('Enter');
  assert.equal(await page.locator('.relation-card').count(), 3);
  await openDrawer(page, 'sidebar');
  await page.locator('#types-none').click();
  assert.equal(await page.locator('.network-node').count(), 3); assert.equal(await page.locator('.network-edge').count(), 0); assert.deepEqual(await slots(page), original);
  await page.locator('[data-type-id="type:synonym"]').check(); assert.equal(await page.locator('.network-edge').count(), 1);
  assert.equal(await page.locator('.edge-count').textContent(), '2');
  await page.locator('.group-row[data-group-id="group:vigorous"]').click();
  await closeDrawers(page);
  assert.equal(await page.locator('.node-member').count(), 0);
  await page.locator('[data-toggle-group="group:vigorous"]').focus(); await page.locator('[data-toggle-group="group:vigorous"]').press('Enter');
  assert.equal(await page.locator('.node-member').count(), 2);
  assert.equal(await page.locator('[data-remove-group="group:vigorous"]').isDisabled(), true);
  await page.locator('[data-entry-id="entry:postgrad:vigorous"]').focus(); await page.locator('[data-entry-id="entry:postgrad:vigorous"]').press('Enter');
  assert.equal(await page.locator('.relation-card').count(), 1);
  assert.match(await page.locator('#member-detail').textContent(), /考研/);
  assert.deepEqual(await slots(page), original);
});

test('type editing, single-link deletion, isolation, removal and undo persist exact identities', { timeout: 60000 }, async t => {
  const { page } = await setup(t); await seed(page);
  await openDrawer(page, 'sidebar');
  await page.locator('.group-row[data-group-id="group:energetic"]').click();
  const before = await read(page), original = await slots(page);
  await openDrawer(page, 'inspector');
  const card = page.locator('[data-link-id="link:one"]');
  // A duplicate type change fails and leaves every concrete relation untouched.
  await card.locator('select').selectOption('type:antonym'); await card.getByRole('button', { name: '保存类型' }).click();
  await waitText(page, '#network-status', '已存在'); assert.deepEqual((await read(page)).graph, before.graph);
  await openDrawer(page, 'sidebar');
  await page.locator('.type-manager summary').click();
  await page.locator('[data-rename-type="type:synonym"]').fill('语义相近'); await page.locator('[data-rename-type="type:synonym"]').press('Enter');
  await waitText(page, '#network-status', '类型改名已保存'); assert.deepEqual((await read(page)).graph.links, before.graph.links);
  await openDrawer(page, 'inspector');
  const one = page.locator('[data-link-id="link:four"]');
  await one.locator('select').selectOption('type:synonym'); await one.getByRole('button', { name: '保存类型' }).click();
  await waitText(page, '#network-status', '修改链接类型已保存'); assert.equal((await read(page)).graph.links.find(link => link.id === 'link:four').typeId, 'type:synonym');
  page.once('dialog', dialog => dialog.accept()); await page.locator('[data-delete-link="link:four"]').click();
  await waitText(page, '#network-status', '删除链接已保存'); assert.equal((await read(page)).graph.links.length, 3); assert.equal((await read(page)).graph.groups.length, 3);
  await openDrawer(page, 'sidebar');
  await page.locator('.group-row[data-group-id="group:quiet"]').click();
  await openDrawer(page, 'inspector');
  assert.equal(await page.locator('[data-remove-group="group:quiet"]').isDisabled(), false);
  page.once('dialog', dialog => dialog.accept()); await page.locator('[data-remove-group="group:quiet"]').click();
  await waitText(page, '#network-status', '移除孤立群已保存'); assert.equal((await read(page)).graph.groups.length, 2);
  await closeDrawers(page); await openStageMenu(page);
  await page.locator('#undo-network').click(); await waitText(page, '#network-status', '撤销“移除孤立群”已保存');
  assert.equal((await read(page)).graph.groups.length, 3); assert.deepEqual(await slots(page), original);
  await page.locator('#undo-network').click(); await waitText(page, '#network-status', '撤销“删除链接”已保存');
  assert.ok((await read(page)).graph.links.some(link => link.id === 'link:four'));
  await page.reload(); await waitText(page, '#library-status', '全部词库');
  assert.equal((await read(page)).graph.links.length, 4); assert.deepEqual(await slots(page), original);
  await page.evaluate(async () => { const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(); try { await store.backup(); } finally { store.close(); } });
});

test('canvas mouse and keyboard navigation preserve graph and save its separate layout', { timeout: 60000 }, async t => {
  const { page } = await setup(t); await seed(page); const before = await read(page);
  const matrix = () => page.locator('#network-world').getAttribute('transform');
  const original = await matrix(), bounds = await page.locator('#star-network').boundingBox();
  await page.mouse.move(bounds.x + 20, bounds.y + 20); await page.mouse.down(); await page.mouse.move(bounds.x + 100, bounds.y + 60, { steps: 5 }); await page.mouse.up();
  assert.notEqual(await matrix(), original);
  const pan = await matrix(); await page.mouse.wheel(0, -100); await page.waitForFunction(value => document.querySelector('#network-world').getAttribute('transform') !== value, pan);
  const wheel = await matrix(); await page.locator('#star-network').focus(); await page.keyboard.press('ArrowLeft'); assert.notEqual(await matrix(), wheel);
  const keyboard = await matrix();
  await page.locator('#star-network').dblclick({ position: { x: 15, y: 15 } }); assert.notEqual(await matrix(), keyboard);
  await page.waitForTimeout(400); const saved = await matrix();
  assert.deepEqual((await read(page)).graph, before.graph);
  await page.reload(); await waitText(page, '#library-status', '全部词库'); assert.equal(await matrix(), saved);
});

test('mobile touch pan, pinch, blank double-tap and node tap have no overflow', { timeout: 60000 }, async t => {
  const { page, context } = await setup(t, { width: 390 }); await seed(page);
  const matrix = () => page.locator('#network-world').getAttribute('transform');
  const bounds = await page.locator('#star-network').boundingBox(), client = await context.newCDPSession(page);
  const point = (id, x, y) => ({ id, x: bounds.x + x, y: bounds.y + y });
  const original = await matrix();
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(1, 20, 35)] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(1, 80, 60)] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); assert.notEqual(await matrix(), original);
  const pan = await matrix();
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(1, 100, 100), point(2, 200, 100)] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(1, 70, 100), point(2, 230, 100)] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); assert.notEqual(await matrix(), pan);
  const pinch = await matrix(); await page.touchscreen.tap(bounds.x + 15, bounds.y + 15); await page.touchscreen.tap(bounds.x + 15, bounds.y + 15);
  assert.notEqual(await matrix(), pinch);
  const scaleOf = value => Number(value.match(/scale\(([^)]+)\)/)[1]);
  assert.ok(Math.abs(scaleOf(await matrix()) - Math.min(3, scaleOf(pinch) * 1.5)) < .001);
  await openStageMenu(page);
  await page.locator('#fit-network').click();
  await closeDrawers(page);
  await page.locator('[data-node-body="group:vigorous"]').tap();
  assert.equal(await page.locator('.network-node.selected').count(), 1); assert.equal(await page.locator('.node-member').count(), 0);
  await page.locator('[data-toggle-group="group:vigorous"]').tap();
  assert.equal(await page.locator('.node-member').count(), 2);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (process.env.STAR_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.STAR_SCREENSHOT_DIR, 'star-network-mobile.png'), fullPage: true });
});

test('flat page opens offline at canonical, query and clean URLs under a deployment subpath', { timeout: 60000 }, async t => {
  const { page, context, url } = await setup(t, { offline: true, prefix: 'elp/' }); await seed(page);
  await page.evaluate(() => navigator.serviceWorker.ready); await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  for (const route of ['star-map.html?view=flat', 'star-map.html?offline=1&view=flat', 'star-map?offline=1&view=flat']) {
    await page.goto(url + route); await waitText(page, '#group-count', '3');
    assert.match(await page.title(), /单词星网/); assert.equal(await page.locator('#word').count(), 0);
    await page.waitForFunction(() => document.querySelector('#library-status').textContent.includes('全部词库'));
    await openDrawer(page, 'sidebar');
    await page.locator('.group-row[data-group-id="group:quiet"]').click();
    assert.equal(await page.locator('.relation-card').count(), 1);
  }
});

test('learning and flat pages share edits; stale writes and transaction failures preserve data', { timeout: 60000 }, async t => {
  const { page, context, url } = await setup(t); await seed(page);
  await openDrawer(page, 'sidebar');
  await page.locator('.group-row[data-group-id="group:energetic"]').click();
  await openDrawer(page, 'inspector');
  const before = await read(page);
  await page.evaluate(() => {
    window.originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) { if (this.name === 'graphs') throw Error('fault-network-save'); return window.originalPut.apply(this, args); };
  });
  page.once('dialog', dialog => dialog.accept()); await page.locator('[data-delete-link="link:four"]').click();
  await waitText(page, '#network-status', 'fault-network-save'); assert.deepEqual(await read(page), before); assert.equal(await page.locator('#undo-network').isDisabled(), true);
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut; });
  const learn = await context.newPage(); learn.on('pageerror', error => { throw error; });
  await learn.goto(url); await learn.waitForFunction(() => document.querySelector('#load-status').textContent === '词库已就绪');
  // The learning card is random; choose a different spelling so this test never creates a forbidden self-link.
  const targetWord = (await learn.locator('#word').textContent()).trim().toLowerCase() === 'quiet' ? 'energetic' : 'quiet';
  await learn.locator('#create-star-link').click(); await learn.locator('#star-target-query').fill(targetWord);
  await learn.locator('.star-target-row input').check(); await learn.locator('#star-link-type').selectOption('new'); await learn.locator('#star-custom-type').fill('跨页关系');
  await learn.locator('#star-link-save').click(); await learn.locator('#star-link-dialog').waitFor({ state: 'hidden' });
  const updated = await read(page); assert.equal(updated.graph.links.length, 5);
  // The first page still has its old head; automatic visibility refresh is not required for safety.
  page.once('dialog', dialog => dialog.accept()); await page.locator('[data-delete-link="link:four"]').click();
  await waitText(page, '#network-status', '其他页面更新'); assert.deepEqual(await read(page), updated);
  await closeDrawers(page); await openStageMenu(page);
  await page.locator('#refresh-network').click(); await waitText(page, '#link-count', '5');
  assert.ok((await read(page)).graph.types.some(type => type.name === '跨页关系'));
});

test('undo retains unrelated edits and refuses conflicts with later modifications', { timeout: 60000 }, async t => {
  const { page } = await setup(t); await seed(page);
  await openDrawer(page, 'sidebar');
  await page.locator('.group-row[data-group-id="group:energetic"]').click();
  await openDrawer(page, 'inspector');
  page.once('dialog', dialog => dialog.accept()); await page.locator('[data-delete-link="link:four"]').click(); await waitText(page, '#network-status', '删除链接已保存');
  await page.evaluate(async () => {
    const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(), model = await import('./src/star-map.mjs'), current = await store.read();
    await store.commit(current.headRevisionId, graph => model.addStarType(graph, '另一页新增', 'type:unrelated')); store.close();
  });
  await closeDrawers(page); await openStageMenu(page);
  await page.locator('#undo-network').click(); await waitText(page, '#network-status', '撤销“删除链接”已保存');
  let saved = await read(page); assert.ok(saved.graph.types.some(type => type.id === 'type:unrelated')); assert.ok(saved.graph.links.some(link => link.id === 'link:four'));
  // Remove it again, then another page creates an equivalent relation with a new ID.
  await closeDrawers(page); await openDrawer(page, 'inspector');
  page.once('dialog', dialog => dialog.accept()); await page.locator('[data-delete-link="link:four"]').click(); await waitText(page, '#network-status', '删除链接已保存');
  await page.evaluate(async () => {
    const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(), model = await import('./src/star-map.mjs'), current = await store.read();
    await store.commit(current.headRevisionId, graph => model.addStarLink(graph, { source: 'toefl', word: 'energetic' }, { source: 'sat', word: 'quiet' }, 'type:antonym', 'link:replacement')); store.close();
  });
  saved = await read(page); await closeDrawers(page); await openStageMenu(page); await page.locator('#undo-network').click(); await waitText(page, '#network-status', '不能撤销'); assert.deepEqual(await read(page), saved);
});

test('unavailable sources retain historical members and unfinished recovery blocks all graph edits', { timeout: 60000 }, async t => {
  const { page, flags } = await setup(t); await seed(page); flags.failed = 'postgrad';
  await page.reload(); await waitText(page, '#library-status', '考研'); await openDrawer(page, 'sidebar'); await page.locator('.group-row[data-group-id="group:vigorous"]').click();
  await openDrawer(page, 'inspector');
  await waitText(page, '[data-member="entry:postgrad:vigorous"]', '历史快照');
  const before = await read(page); assert.equal(before.graph.links.length, 4);
  await page.evaluate(() => localStorage.setItem('elp-star-private-journal-v1', '{incomplete'));
  page.once('dialog', dialog => dialog.accept()); await page.locator('[data-delete-link="link:one"]').click();
  await waitText(page, '#network-status', '返回学习页'); assert.deepEqual(await read(page), before);
  await page.evaluate(() => localStorage.removeItem('elp-star-private-journal-v1'));
  flags.failed = ''; await openDrawer(page, 'sidebar'); await page.locator('#retry-vocabulary').click(); await waitText(page, '#library-status', '全部词库');
  assert.equal((await read(page)).graph.links.length, 4);
});

test('new types follow all-selected state and multi-selection does not change layout', { timeout: 60000 }, async t => {
  const { page } = await setup(t); await seed(page); const original = await slots(page);
  await openDrawer(page, 'sidebar');
  await page.locator('.type-manager summary').click();
  await page.locator('#new-type-name').fill('全选后新增'); await page.locator('#new-type-form button').click(); await waitText(page, '#network-status', '添加类型已保存');
  const type1 = (await read(page)).graph.types.find(type => type.name === '全选后新增'); assert.equal(await page.locator(`[data-type-id="${type1.id}"]`).isChecked(), true);
  await page.locator('#types-none').click();
  await page.locator('#new-type-name').fill('全不选后新增'); await page.locator('#new-type-form button').click(); await waitText(page, '#type-filters', '全不选后新增');
  const type2 = (await read(page)).graph.types.find(type => type.name === '全不选后新增'); assert.equal(await page.locator(`[data-type-id="${type2.id}"]`).isChecked(), false);
  await page.locator('.group-row[data-group-id="group:vigorous"]').click(); await page.locator('.group-row[data-group-id="group:energetic"]').click();
  await closeDrawers(page);
  assert.equal(await page.locator('.network-node.selected').count(), 2); assert.equal(await page.locator('.node-member').count(), 0);
  for(const id of ['vigorous','energetic']) { await page.locator(`[data-toggle-group="group:${id}"]`).focus(); await page.locator(`[data-toggle-group="group:${id}"]`).press('Enter'); }
  assert.equal(await page.locator('.node-member').count(), 3);
  assert.equal(await page.locator('[data-remove-group="group:vigorous"]').isDisabled(), true);
  await page.locator('[data-toggle-group="group:vigorous"]').focus(); await page.locator('[data-toggle-group="group:vigorous"]').press('Enter');
  assert.equal(await page.locator('.network-node.selected').count(), 2); assert.equal(await page.locator('.node-member').count(), 1);
  assert.deepEqual(await slots(page), original);
  if (process.env.STAR_SCREENSHOT_DIR) { await openDrawer(page, 'sidebar'); await page.locator('#types-all').click(); await closeDrawers(page); await openStageMenu(page); await page.locator('#fit-network').click(); await closeDrawers(page); await page.screenshot({ path: path.join(process.env.STAR_SCREENSHOT_DIR, 'star-network-desktop.png'), fullPage: true }); }
});

test('v1 database upgrade retains graph history and adds separate views without touching facts', { timeout: 60000 }, async t => {
  const { page } = await setup(t, { legacy: true });
  const current = await read(page); assert.equal(current.graphId, 'legacy-root'); assert.ok(current.graph.links.some(link => link.id === 'link:legacy'));
  const outcome = await page.evaluate(async () => {
    const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(), record = await store.read();
    try {
      // The live page may already have persisted its initial cell; the saved cell must remain stable.
      const firstView = await store.saveView(record.graphId, { positions: { 'group:vigorous': { col: 7, row: 2 } }, camera: { x: 10, y: 20, scale: 1 } });
      // A later stale view save cannot relocate a previously saved cell.
      await store.saveView(record.graphId, { positions: { 'group:vigorous': { col: 99, row: 99 } }, camera: { x: 20, y: 30, scale: 1 } });
      const view = await store.readView(record.graphId), after = await store.read(), backup = await store.backup();
      let failure = ''; try { await store.saveView('another-graph', {}); } catch (error) { failure = error.message; }
      return { record, after, firstView, view, backup, failure };
    } finally { store.close(); }
  });
  assert.deepEqual(outcome.after, outcome.record); assert.deepEqual(outcome.view.positions, outcome.firstView.positions);
  assert.match(outcome.failure, /被替换/); assert.equal(outcome.backup.record.graph.links[0].id, 'link:legacy');
});
