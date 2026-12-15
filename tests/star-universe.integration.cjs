const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const rows = ['alpha', 'beta', 'gamma', 'quiet', 'calm', 'delta'].map(word => ({ word, translations: [{ translation: `释义 ${word}`, type: 'n.' }] }));
async function setup(t, { width = 1440, offline = false, prefix = '', noGL = false, reducedMotion = false, missingModule = false } = {}) {
  const server = http.createServer((req, res) => {
    let name = new URL(req.url, 'http://localhost').pathname.replace(/^\/+/, '');
    if (prefix) { if (!name.startsWith(prefix)) return res.writeHead(404).end(); name = name.slice(prefix.length); }
    if (!name) name = 'index.html'; if (name === 'star-map') name = 'star-map.html';
    if (name.startsWith('data/')) {
      res.setHeader('Content-Type', 'application/json');
      if (name.endsWith('.jsonl')) return res.end('');
      if (name.includes('etymology')) return res.end('{"entries":{}}');
      return res.end(JSON.stringify(name === 'data/cet6-core.json' ? rows : name === 'data/postgrad-core.json' ? [rows[0]] : name === 'data/toefl-core.json' ? [rows[1]] : []));
    }
    if (missingModule && name === 'src/star-universe.mjs') return res.writeHead(503).end();
    const file = path.resolve(root, name); if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    try { res.setHeader('Content-Type', { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream'); res.end(fs.readFileSync(file)); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width, height: 960 }, hasTouch: width < 500, serviceWorkers: offline ? 'allow' : 'block', reducedMotion: reducedMotion ? 'reduce' : 'no-preference' });
  if (noGL) await context.addInitScript(() => { const original = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...args) { return type === 'webgl2' ? null : original.call(this, type, ...args); }; });
  const page = await context.newPage(), errors = [], requests = [], url = `http://127.0.0.1:${server.address().port}/${prefix}`;
  page.on('pageerror', error => errors.push(error.message)); page.on('request', request => requests.push(request.url()));
  t.after(async () => { await browser.close(); await new Promise(resolve => server.close(resolve)); assert.deepEqual(errors, []); });
  await page.goto(url + 'star-map.html');
  await page.waitForFunction(() => document.querySelector('#library-status').textContent.includes('全部词库'));
  if (noGL || missingModule) await page.locator('#universe-fallback').waitFor({ state: 'visible' }); else await ready(page);
  return { page, context, url, requests };
}
async function ready(page) {
  await page.waitForFunction(() => document.querySelector('#star-universe').dataset.state === 'ready' && Number(document.querySelector('#star-universe').dataset.frames) > 0);
}
async function settled(page) { await page.waitForFunction(() => document.querySelector('#star-universe').dataset.animating === 'false' && document.querySelector('#star-universe').dataset.pending === 'false'); }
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
  await page.evaluate(async rows => {
    const m = await import('./src/star-map.mjs'), store = await (await import('./src/star-map-store.mjs')).openStarMapStore(), before = await store.read();
    const entry = word => ({ ...rows.find(row => row.word === word), source: 'cet6' });
    let graph = m.addStarLink(m.createStarMap(), entry('alpha'), entry('beta'), 'type:synonym', 'one');
    graph = m.addStarLink(graph, entry('beta'), entry('gamma'), 'type:antonym', 'two');
    graph = m.addStarLink(graph, entry('quiet'), entry('calm'), 'type:synonym', 'three');
    graph = m.refreshStarMapMembers(graph, { cet6: rows, postgrad: [rows[0]], toefl: [rows[1]], private: [] }, { cet6: 'loaded', postgrad: 'loaded', toefl: 'loaded', private: 'loaded' });
    await store.commit(before.headRevisionId, () => graph); store.close();
  }, rows);
  await openStageMenu(page);
  await page.locator('#refresh-network').click();
  await page.waitForFunction(() => document.querySelector('#star-universe').dataset.groups === '5'); await settled(page);
  await closeDrawers(page);
}
async function read(page) { return page.evaluate(async () => { const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(); try { const backup = await store.backup(); delete backup.exportedAt; return { record: await store.read(), backup }; } finally { store.close(); } }); }
const label = (page, word) => page.locator(`[data-universe-group="group:${word}"]`);
const vector = (node, key) => node.getAttribute(`data-${key}`).then(JSON.parse);
async function pose(page) { return page.locator('#star-universe').getAttribute('data-pose').then(JSON.parse); }
const distance = (a, b) => Math.hypot(...a.map((value, index) => value - b[index]));

for (const width of [1440, 390]) test(`real graph view, one-hop gathering, multi-selection and recovery ${width}px`, { timeout: 90000 }, async t => {
  const { page, requests, url } = await setup(t, { width }); await seed(page);
  assert.equal(await page.locator('#canvas-container').getAttribute('data-view'), '3d');
  const before = await read(page), flat = await page.locator('.network-node').evaluateAll(nodes => nodes.map(node => [node.dataset.groupId, node.getAttribute('transform')]));
  assert.equal(await page.locator('[data-universe-group]').count(), 5); assert.equal(await page.locator('#universe-auto-rotate').isChecked(), false);
  const baseAlpha = await vector(label(page, 'alpha'), 'base-position'), baseGamma = await vector(label(page, 'gamma'), 'base-position');
  await openDrawer(page, 'sidebar');
  await page.locator('.group-row[data-group-id="group:alpha"]').click(); await closeDrawers(page); await settled(page);
  assert.deepEqual(JSON.parse(await page.locator('#star-universe').getAttribute('data-neighbors')), ['group:beta']);
  assert.deepEqual(JSON.parse(await page.locator('#star-universe').getAttribute('data-highlighted')), ['one']);
  assert.ok(distance(await vector(label(page, 'alpha'), 'world-position'), baseAlpha) > 1);
  assert.ok(distance(await vector(label(page, 'gamma'), 'world-position'), baseGamma) < .001);
  assert.equal(await page.locator('[data-universe-entry]').count(), 0);
  await label(page, 'alpha').locator('.universe-toggle').click(); await settled(page);
  assert.equal(await page.locator('[data-universe-entry]').count(), 2);
  const connected = await page.locator('#star-universe').evaluate(canvas => JSON.parse(canvas.dataset.edgeEndpoints));
  assert.ok(connected.some(edge => edge.from === 'entry:cet6:alpha' && edge.fromExpanded || edge.to === 'entry:cet6:alpha' && edge.toExpanded));
  assert.ok(connected.every(edge => !edge.from.includes('postgrad:alpha') && !edge.to.includes('postgrad:alpha')));
  assert.equal(await label(page, 'alpha').locator('.universe-word').getAttribute('aria-pressed'), 'true');
  await openDrawer(page, 'sidebar');
  await page.locator('.group-row[data-group-id="group:gamma"]').click(); await closeDrawers(page); await settled(page);
  assert.deepEqual(JSON.parse(await page.locator('#star-universe').getAttribute('data-selected')), ['group:alpha', 'group:gamma']);
  assert.ok(distance(await vector(label(page, 'alpha'), 'world-position'), await vector(label(page, 'alpha'), 'target-position')) < .001);
  await label(page, 'gamma').locator('.universe-toggle').click(); await settled(page);
  const layout = await page.evaluate(() => {
    const rect = node => { const r = node.getBoundingClientRect(); return { x:r.x, y:r.y, right:r.right, bottom:r.bottom, width:r.width, height:r.height }; };
    return { nodes: [...document.querySelectorAll('[data-universe-group]:not([hidden])')].map(node => ({ id:node.dataset.universeGroup, rect:rect(node) })), sources: [...document.querySelectorAll('[data-universe-entry]:not([hidden])')].map(node => ({ id:node.dataset.universeEntry, parent:node.dataset.universeEntry.split(':').slice(2).join(':'), rect:rect(node) })) };
  });
  for (const source of layout.sources) {
    const parent = layout.nodes.find(node => node.id === 'group:' + source.parent);
    assert.ok(parent, 'expanded parent label must stay visible');
    assert.ok(Math.abs(source.rect.x - parent.rect.x) < 230 && Math.abs(source.rect.y - parent.rect.y) < 160, 'source stays visually close to its word');
    for (const node of layout.nodes) assert.ok(source.rect.right <= node.rect.x || node.rect.right <= source.rect.x || source.rect.bottom <= node.rect.y || node.rect.bottom <= source.rect.y, 'source must not cover a word or its plus button');
  }
  // Expanded micro endpoints retain their concrete library identity without replacing group selection.
  await page.locator('[data-universe-entry="entry:postgrad:alpha"]').click();
  assert.match(await page.locator('#member-detail').textContent(), /考研/);
  assert.equal(await page.locator('.network-inspector .relation-card').count(), 0);
  assert.equal(JSON.parse(await page.locator('#star-universe').getAttribute('data-selected')).length, 2);
  await openDrawer(page, 'sidebar');
  await page.locator('#types-none').click(); await settled(page);
  assert.equal(await page.locator('#star-universe').getAttribute('data-edges'), '0'); assert.equal(await page.locator('#star-universe').getAttribute('data-groups'), '5');
  assert.deepEqual(JSON.parse(await page.locator('#star-universe').getAttribute('data-neighbors')), []);
  assert.ok(distance(await vector(label(page, 'beta'), 'world-position'), await vector(label(page, 'beta'), 'base-position')) < .001);
  await page.locator('#types-all').click(); await closeDrawers(page); await settled(page);
  if (process.env.STAR_SCREENSHOT_DIR) { await page.locator('#star-universe').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(process.env.STAR_SCREENSHOT_DIR, `star-universe-${width}.png`) }); }
  await openStageMenu(page);
  await page.locator('#universe-exit-focus').click(); await closeDrawers(page); await settled(page);
  for (const word of ['alpha', 'beta', 'gamma', 'quiet', 'calm']) assert.ok(distance(await vector(label(page, word), 'world-position'), await vector(label(page, word), 'base-position')) < .001);
  assert.deepEqual(await read(page), before);
  await openDrawer(page, 'header');
  await page.locator('#view-flat').click(); await closeDrawers(page); assert.equal(await page.locator('#star-network').isVisible(), true);
  assert.deepEqual(await page.locator('.network-node').evaluateAll(nodes => nodes.map(node => [node.dataset.groupId, node.getAttribute('transform')])), flat);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const origin = new URL(url).origin; assert.ok(requests.every(request => new URL(request).origin === origin));
});

test('ray selection, drag takeover, zoom and idle rendering', { timeout: 90000 }, async t => {
  const { page } = await setup(t); await seed(page);
  const chosen = label(page, 'alpha'), point = await chosen.evaluate(node => ({ x: Number(node.dataset.screenX), y: Number(node.dataset.screenY) })), bounds = await page.locator('#star-universe').boundingBox();
  await page.mouse.click(bounds.x + point.x, bounds.y + point.y); await settled(page);
  assert.deepEqual(JSON.parse(await page.locator('#star-universe').getAttribute('data-selected')), ['group:alpha']);
  assert.equal(await page.locator('#universe-forward').count(), 0);
  await openDrawer(page, 'sidebar');
  await page.locator('.group-row[data-group-id="group:beta"]').click();
  await closeDrawers(page);
  await page.mouse.move(bounds.x + bounds.width * .6, bounds.y + bounds.height * .4); await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width * .6 + 100, bounds.y + bounds.height * .4 + 50, { steps: 8 }); await page.mouse.up();
  assert.equal(await page.locator('#star-universe').getAttribute('data-camera-owner'), 'user');
  await settled(page); const stopped = await pose(page); await page.waitForTimeout(250); assert.deepEqual(await pose(page), stopped);
  const frames = await page.locator('#star-universe').getAttribute('data-frames'); await page.waitForTimeout(160); assert.equal(await page.locator('#star-universe').getAttribute('data-frames'), frames);
  await openStageMenu(page);
  await page.locator('#universe-auto-rotate').check(); await page.waitForFunction(previous => document.querySelector('#star-universe').dataset.pose !== previous, JSON.stringify(stopped));
  await page.locator('#universe-auto-rotate').uncheck(); await closeDrawers(page); await page.waitForTimeout(100); const manualStop = await pose(page); await page.waitForTimeout(160); assert.deepEqual(await pose(page), manualStop);
  const beforeZoom = await pose(page); await page.mouse.move(bounds.x + 25, bounds.y + 25); await page.mouse.wheel(0, -120); await page.waitForFunction(previous => document.querySelector('#star-universe').dataset.pose !== previous, JSON.stringify(beforeZoom));
});

for (const reason of ['noGL', 'missingModule']) test(`3D failure falls back to the existing usable 2D page: ${reason}`, { timeout: 60000 }, async t => {
  const { page } = await setup(t, { [reason]: true });
  assert.equal(await page.locator('#canvas-container').getAttribute('data-view'), 'flat'); assert.equal(await page.locator('#star-network').isVisible(), true);
  assert.match(await page.locator('#universe-fallback').textContent(), /二维星网/);
  await page.locator('#empty-create').click(); await page.locator('#from-query').fill('alpha'); await page.locator('#from-results input[value="cet6:alpha"]').check();
  await page.locator('#to-query').fill('beta'); await page.locator('#to-results input[value="cet6:beta"]').check();
  await page.locator('#save-network-link').click(); await page.locator('#network-link-dialog').waitFor({ state: 'hidden' }); assert.equal((await read(page)).record.graph.links.length, 1);
});

test('touch rotation and zoom remain; blank double-tap, double-click and Enter do not advance', { timeout: 90000 }, async t => {
  const { page, context } = await setup(t, { width: 390 }); await seed(page);
  await page.locator('#star-universe').scrollIntoViewIfNeeded();
  const bounds = await page.locator('#star-universe').boundingBox(), client = await context.newCDPSession(page);
  const touch = (id, x, y) => ({ id, x: bounds.x + x, y: bounds.y + y });
  const initial = await pose(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch(1, 30, 35)] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touch(1, 100, 65)] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForFunction(previous => document.querySelector('#star-universe').dataset.pose !== previous, JSON.stringify(initial));
  const rotated = await pose(page); assert.ok(distance(rotated.position, initial.position) > .1); assert.ok(Math.abs(distance(rotated.position, rotated.target) - distance(initial.position, initial.target)) < .01);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch(1, 100, 120), touch(2, 220, 120)] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touch(1, 75, 120), touch(2, 245, 120)] });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForFunction(previous => document.querySelector('#star-universe').dataset.pose !== previous, JSON.stringify(rotated));
  const pinched = await pose(page); assert.ok(distance(pinched.position, pinched.target) < distance(rotated.position, rotated.target));
  assert.deepEqual(JSON.parse(await page.locator('#star-universe').getAttribute('data-selected')), []);
  await page.touchscreen.tap(bounds.x + 15, bounds.y + 40); await page.touchscreen.tap(bounds.x + 15, bounds.y + 40);
  await page.waitForTimeout(180); assert.deepEqual(await pose(page), pinched);
  await page.waitForTimeout(520); await page.locator('#star-universe').dblclick({ position: { x: 15, y: 40 } });
  await page.waitForTimeout(150); assert.deepEqual(await pose(page), pinched);
  await page.locator('#star-universe').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(100); assert.deepEqual(await pose(page), pinched);

});

test('3D and flat share relationship edits and undo without duplicate graph state', { timeout: 90000 }, async t => {
  const { page } = await setup(t); await seed(page);
  await openDrawer(page, 'sidebar');
  await page.locator('.group-row[data-group-id="group:alpha"]').click(); await closeDrawers(page); await settled(page);
  await openStageMenu(page);
  await page.locator('#create-network-link').click(); await page.locator('#from-query').fill('alpha'); await page.locator('#from-results input[value="cet6:alpha"]').check();
  await page.locator('#to-query').fill('gamma'); await page.locator('#to-results input[value="cet6:gamma"]').check(); await page.locator('#network-link-type').selectOption('type:antonym');
  await page.locator('#save-network-link').click(); await page.locator('#network-link-dialog').waitFor({ state: 'hidden' }); await closeDrawers(page); await settled(page);
  const added = (await read(page)).record.graph.links.find(link => !['one', 'two', 'three'].includes(link.id)); assert.ok(added);
  await openDrawer(page, 'header');
  await page.locator('#view-flat').click(); assert.equal(await page.locator('.network-edge').count(), 4);
  assert.ok((await read(page)).record.graph.links.some(link => link.id === added.id));
  await page.locator('#view-universe').click(); await closeDrawers(page); await ready(page); await settled(page);
  await openDrawer(page, 'inspector');
  page.once('dialog', dialog => dialog.accept()); await page.locator(`[data-delete-link="${added.id}"]`).click();
  await page.waitForFunction(id => !document.querySelector(`[data-delete-link="${id}"]`), added.id); await closeDrawers(page); await settled(page);
  assert.equal((await read(page)).record.graph.links.length, 3);
  await openStageMenu(page);
  await page.locator('#undo-network').click(); await page.waitForFunction(() => document.querySelector('#link-count').textContent === '4'); await settled(page);
  assert.ok((await read(page)).record.graph.links.some(link => link.id === added.id));
  await page.reload(); await ready(page); await page.waitForFunction(() => document.querySelector('#star-universe').dataset.groups === '5');
  assert.equal((await read(page)).record.graph.links.length, 4);
});

test('reduced motion, expansion toggles and context loss preserve facts and support fallback', { timeout: 90000 }, async t => {
  const { page } = await setup(t, { reducedMotion: true }); await seed(page); const before = await read(page);
  await openDrawer(page, 'sidebar');
  await page.locator('.group-row[data-group-id="group:alpha"]').click(); await closeDrawers(page); await settled(page);
  assert.ok(distance(await vector(label(page, 'alpha'), 'world-position'), await vector(label(page, 'alpha'), 'target-position')) < .001);
  const selected = await page.locator('#star-universe').getAttribute('data-selected');
  assert.equal(await page.locator('[data-universe-entry]').count(), 0);
  await label(page, 'alpha').locator('.universe-toggle').click(); await settled(page);
  assert.equal(await page.locator('[data-universe-entry]').count(), 2);
  await label(page, 'alpha').locator('.universe-toggle').click(); await settled(page);
  assert.equal(await page.locator('#star-universe').getAttribute('data-selected'), selected); assert.equal(await page.locator('[data-universe-entry]').count(), 0);
  await label(page, 'alpha').locator('.universe-toggle').click(); await settled(page); assert.equal(await page.locator('[data-universe-entry]').count(), 2);
  await page.evaluate(() => document.querySelector('#star-universe').dispatchEvent(new Event('webglcontextlost', { cancelable: true })));
  await page.locator('#universe-fallback').waitFor({ state: 'visible' }); assert.equal(await page.locator('#star-network').isVisible(), true);
  assert.deepEqual(await read(page), before);
  // All graph management remains in the shared DOM controls after losing the renderer.
  assert.equal(await page.locator('[data-remove-group="group:alpha"]').isDisabled(), true);
});

test('real 3D modules and graph reopen offline at query and clean routes under a subpath', { timeout: 90000 }, async t => {
  const { page, context, url } = await setup(t, { offline: true, prefix: 'elp/' }); await seed(page);
  await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await ready(page);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller); await context.setOffline(true);
  for (const route of ['star-map.html?view=3d&offline=1', 'star-map?view=3d&offline=1']) {
    await page.goto(url + route); await ready(page); await page.waitForFunction(() => document.querySelector('#star-universe').dataset.groups === '5'); await settled(page);
    assert.equal(await page.locator('#canvas-container').getAttribute('data-view'), '3d');
    assert.equal((await read(page)).record.graph.links.length, 3);
    await openDrawer(page, 'sidebar');
    await page.locator('.group-row[data-group-id="group:alpha"]').click(); await closeDrawers(page); await settled(page);
    assert.deepEqual(JSON.parse(await page.locator('#star-universe').getAttribute('data-neighbors')), ['group:beta']);
  }
});

test('cluster layout is saved independently, unchanged by filters and restored on reload', { timeout: 90000 }, async t => {
  const { page } = await setup(t); await seed(page);
  const positions = async () => page.locator('[data-universe-group]').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [node.dataset.universeGroup, JSON.parse(node.dataset.basePosition)])));
  const beforeGraph = await read(page), initial = await positions();
  await openDrawer(page, 'sidebar');
  await page.locator('#types-none').click(); await settled(page); assert.deepEqual(await positions(), initial);
  await page.locator('.group-row[data-group-id="group:alpha"]').click(); await closeDrawers(page); await settled(page);
  await openStageMenu(page);
  await page.locator('#universe-exit-focus').click(); await closeDrawers(page); await settled(page); assert.deepEqual(await positions(), initial);
  const state = await read(page); assert.deepEqual(state, beforeGraph);
  await page.waitForTimeout(500); await page.reload(); await ready(page); await page.waitForFunction(() => document.querySelector('#star-universe').dataset.groups === '5'); await settled(page);
  assert.deepEqual(await positions(), initial); assert.deepEqual(await read(page), beforeGraph);
  const view = await page.evaluate(async () => { const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(), graph = await store.read(); try { return await store.readUniverseView(graph.graphId); } finally { store.close(); } });
  assert.equal(view.version, 1); assert.ok(view.signature); assert.equal(Object.keys(view.positions).length, 5);
});

test('newly linked neighbors enter existing cluster while unchanged groups keep their coordinates', { timeout: 90000 }, async t => {
  const { page } = await setup(t); await seed(page);
  const positions = async () => page.locator('[data-universe-group]').evaluateAll(nodes => Object.fromEntries(nodes.map(node => [node.dataset.universeGroup, JSON.parse(node.dataset.basePosition)])));
  const first = await positions();
  await openStageMenu(page);
  await page.locator('#create-network-link').click(); await page.locator('#from-query').fill('alpha'); await page.locator('#from-results input[value="cet6:alpha"]').check();
  await page.locator('#to-query').fill('delta'); await page.locator('#to-results input[value="cet6:delta"]').check(); await page.locator('#save-network-link').click(); await page.locator('#network-link-dialog').waitFor({ state: 'hidden' });
  await closeDrawers(page);
  await page.waitForFunction(() => document.querySelector('#star-universe').dataset.groups === '6'); await settled(page);
  const next = await positions();
  for (const id of Object.keys(first)) assert.deepEqual(next[id], first[id]);
  assert.ok(distance(next['group:alpha'], next['group:delta']) < 12);
  await page.waitForTimeout(500); await page.reload(); await ready(page); await page.waitForFunction(() => document.querySelector('#star-universe').dataset.groups === '6'); await settled(page);
  assert.deepEqual(await positions(), next);
});

test('concurrent tabs adding distinct neighbors merge persisted layout without overwriting either slot', { timeout: 90000 }, async t => {
  const { page, context, url } = await setup(t); await seed(page); await page.waitForTimeout(500);
  const second = await context.newPage(); await second.goto(url + 'star-map.html'); await ready(second);
  await second.waitForFunction(() => document.querySelector('#star-universe').dataset.groups === '5'); await settled(second);
  const result = await page.evaluate(async () => {
    const { stableUniverseLayout } = await import('./src/star-universe-layout.mjs'), m = await import('./src/star-map.mjs');
    const one = await (await import('./src/star-map-store.mjs')).openStarMapStore(), two = await (await import('./src/star-map-store.mjs')).openStarMapStore();
    try {
      const current = await one.read(), previous = await one.readUniverseView(current.graphId);
      let graph = m.addStarLink(current.graph, { source:'cet6',word:'alpha' }, { source:'cet6',word:'delta' }, 'type:synonym', 'tab-one');
      graph = m.addStarLink(graph, { source:'cet6',word:'beta' }, { source:'cet6',word:'extra' }, 'type:synonym', 'tab-two');
      await one.commit(current.headRevisionId, () => graph);
      const first = stableUniverseLayout(graph, previous), second = structuredClone(first);
      second.positions['group:extra'] = second.positions['group:extra'].map((value, axis) => value + (axis === 0 ? 31 : 0));
      const a = await one.saveUniverseView(current.graphId, first), b = await two.saveUniverseView(current.graphId, second), persisted = await one.readUniverseView(current.graphId);
      return { a, b, persisted, graph: await one.read() };
    } finally { one.close(); two.close(); }
  });
  assert.deepEqual(result.b.positions, result.a.positions); assert.deepEqual(result.persisted.positions, result.a.positions);
  assert.equal(result.graph.graph.links.length,5);
});
