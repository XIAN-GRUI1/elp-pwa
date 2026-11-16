const { test, expect } = require('@playwright/test');

test('immersive layout follows the learning theme and reveals controls on demand', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('elp-theme-v1', 'night'));
  await page.goto('/star-map.html');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
  await expect(page.locator('#star-universe')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('#network-sidebar')).toBeHidden();
  await expect(page.locator('#network-inspector')).toBeHidden();
  await expect(page.locator('#network-header')).toBeHidden();
  expect(await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight, iw: innerWidth, ih: innerHeight }))).toEqual(await page.evaluate(() => ({ w: innerWidth, h: innerHeight, iw: innerWidth, ih: innerHeight })));
  const canvas = await page.locator('#star-universe').boundingBox();
  expect(canvas.width).toBeGreaterThanOrEqual(page.viewportSize().width - 1);
  expect(canvas.height).toBeGreaterThanOrEqual(page.viewportSize().height - 1);
  await page.locator('#sidebar-toggle').click();
  await expect(page.locator('#network-sidebar')).toBeVisible();
  await expect(page.locator('#sidebar-toggle')).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#sidebar-toggle').click();
  await page.locator('#inspector-toggle').click();
  await expect(page.locator('#network-inspector')).toBeVisible();
  await page.locator('#inspector-toggle').click();
  await page.locator('.stage-menu summary').click();
  await expect(page.locator('#zoom-in')).toBeVisible();
  await page.locator('#zoom-in').click();
  await page.locator('#header-toggle').click();
  await expect(page.locator('#view-flat')).toBeVisible();
  await page.locator('#view-flat').click();
  await expect(page.locator('#star-network')).toBeVisible();
});
