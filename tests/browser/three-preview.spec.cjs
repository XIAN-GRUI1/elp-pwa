const { test, expect } = require('@playwright/test');

const ready = page => expect(page.locator('#three-status')).toHaveAttribute('data-state', 'ready');

test('local Three.js renders, selects, rotates and resets without external dependencies', async ({ page }, testInfo) => {
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(request.url()));
  await page.goto('/three-preview.html');
  await ready(page);
  await expect(page.locator('#three-status')).toContainText('Three.js r187');
  const labels = page.locator('.word-label');
  await expect(labels).toHaveCount(6);
  await labels.first().click();
  await expect(page.locator('#three-selection')).toContainText('vigorous');
  await expect(labels.first()).toHaveAttribute('aria-pressed', 'true');
  // Select a visible sphere through raycasting, separately from the HTML label.
  const point = await labels.nth(1).evaluate(label => ({ x: parseFloat(label.style.left), y: parseFloat(label.style.top) }));
  const bounds = await page.locator('#three-canvas').boundingBox();
  if (testInfo.project.use.isMobile) await page.touchscreen.tap(bounds.x + point.x, bounds.y + point.y);
  else await page.mouse.click(bounds.x + point.x, bounds.y + point.y);
  await expect(page.locator('#three-selection')).toContainText('energetic');
  const original = await labels.first().getAttribute('style');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 45);
  await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width / 2 + 65, bounds.y + 75, { steps: 8 }); await page.mouse.up();
  await expect(labels.first()).not.toHaveAttribute('style', original);
  await page.locator('#three-reset').click();
  const afterReset = await labels.nth(1).evaluate(label => ({ x: parseFloat(label.style.left), y: parseFloat(label.style.top) }));
  expect(afterReset.x).toBeCloseTo(point.x, 3); expect(afterReset.y).toBeCloseTo(point.y, 3);
  const zoomBefore = await labels.first().getAttribute('style');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.wheel(0, -160);
  await expect(labels.first()).not.toHaveAttribute('style', zoomBefore);
  await page.locator('#three-reset').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const origin = new URL(testInfo.project.use.baseURL).origin;
  expect(requests.every(url => new URL(url).origin === origin)).toBe(true);
  expect(errors).toEqual([]);
  await testInfo.attach('three-preview', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
});

test('Three.js preview reopens offline with local core and OrbitControls', async ({ page, context }) => {
  await page.goto('/three-preview.html'); await ready(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload(); await ready(page);
  for (const route of ['/three-preview.html?offline=1', '/three-preview?offline=1']) {
    await page.goto(route); await ready(page);
  }
  await page.locator('.word-label').first().click();
  await expect(page.locator('#three-selection')).toContainText('vigorous');
});

test('WebGL2 unavailable offers a working route back to the flat map', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgl2' ? null : original.call(this, type, ...args);
    };
  });
  await page.goto('/three-preview.html');
  await expect(page.locator('#three-status')).toHaveAttribute('data-state', 'unavailable');
  await expect(page.locator('#three-fallback')).toBeVisible();
  await page.locator('#three-fallback a').click();
  await expect(page.locator('#star-network')).toBeVisible();
  expect(errors).toEqual([]);
});
