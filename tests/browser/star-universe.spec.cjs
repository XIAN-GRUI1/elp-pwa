const { test, expect } = require('@playwright/test');
const ready = page => expect(page.locator('#star-universe')).toHaveAttribute('data-state', 'ready');
async function seedReal(page) {
  await page.evaluate(async () => {
    const v = await import('./src/vocabulary.mjs'), m = await import('./src/star-map.mjs'), { openStarMapStore } = await import('./src/star-map-store.mjs');
    const data = { private: [] }, statuses = { private: 'loaded' };
    await Promise.all(Object.entries(v.LIBRARIES).filter(([id]) => id !== 'private').map(async ([id]) => { data[id] = await v.loadBuiltInLibrary(id, fetch); statuses[id] = 'loaded'; }));
    const from = { ...data.cet6.find(entry => entry.word === 'vigorous'), source: 'cet6' }, to = { ...data.toefl.find(entry => entry.word === 'energetic'), source: 'toefl' };
    if (!from.word || !to.word) throw Error('真实词库样例不存在');
    const store = await openStarMapStore(), current = await store.read();
    await store.commit(current.headRevisionId, graph => m.refreshStarMapMembers(m.addStarLink(graph, from, to, 'type:synonym', 'link:real-universe'), data, statuses)); store.close();
  });
  await page.locator('.stage-menu summary').click(); await page.locator('#refresh-network').click(); await page.locator('.stage-menu summary').click();
  await page.locator('#sidebar-toggle').click(); await expect(page.locator('#group-count')).toHaveText('2');
}
async function read(page) { return page.evaluate(async () => { const store = await (await import('./src/star-map-store.mjs')).openStarMapStore(); try { return await store.read(); } finally { store.close(); } }); }

test('real vocabulary uses the 3D view and shares selection, members and filtering with flat', async ({ page }, testInfo) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message)); await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/star-map.html'); await ready(page); await expect(page.locator('#library-status')).toContainText('全部词库'); await seedReal(page);
  const before = await read(page);
  await page.locator('.group-row[data-group-id="group:vigorous"]').click(); await expect(page.locator('#star-universe')).toHaveAttribute('data-animating', 'false');
  await expect(page.locator('#star-universe')).toHaveAttribute('data-neighbors', '["group:energetic"]');
  await expect(page.locator('[data-universe-entry]')).toHaveCount(0);
  await page.locator('[data-universe-group="group:vigorous"] .universe-toggle').click();
  await expect(page.locator('[data-universe-entry="entry:cet6:vigorous"]')).toBeAttached();
  await page.locator('#types-none').click(); await expect(page.locator('#star-universe')).toHaveAttribute('data-edges', '0');
  await expect(page.locator('#star-universe')).toHaveAttribute('data-groups', '2'); await expect(page.locator('#star-universe')).toHaveAttribute('data-neighbors', '[]');
  await page.locator('#types-all').click(); await expect(page.locator('#star-universe')).toHaveAttribute('data-animating', 'false');
  await page.locator('#star-universe').scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await testInfo.attach('real-universe', { body: await page.screenshot(), contentType: 'image/png' });
  await page.locator('#header-toggle').click(); await page.locator('#view-flat').click(); await expect(page.locator('#star-network')).toBeVisible(); await expect(page.locator('.network-node')).toHaveCount(2);
  expect(await read(page)).toEqual(before); expect(errors).toEqual([]);
});

test('real 3D page and local Three.js modules reopen offline', async ({ page, context }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/star-map.html'); await ready(page); await expect(page.locator('#library-status')).toContainText('全部词库'); await seedReal(page);
  await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true); await page.goto('/star-map.html?view=3d&offline=1'); await ready(page);
  await expect(page.locator('#star-universe')).toHaveAttribute('data-groups', '2'); await expect(page.locator('#library-status')).toContainText('全部词库');
  expect((await read(page)).graph.links[0].id).toBe('link:real-universe'); expect(errors).toEqual([]);
});

test('actual star map degrades to working flat management when WebGL2 is unavailable', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { const original = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...args) { return type === 'webgl2' ? null : original.call(this, type, ...args); }; });
  await page.goto('/star-map.html'); await expect(page.locator('#universe-fallback')).toBeVisible(); await expect(page.locator('#star-network')).toBeVisible();
  await expect(page.locator('#library-status')).toContainText('全部词库'); await seedReal(page);
  await expect(page.locator('.network-node')).toHaveCount(2); expect(errors).toEqual([]);
});
