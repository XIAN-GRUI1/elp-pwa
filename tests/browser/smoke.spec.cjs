const { test, expect } = require('@playwright/test');

async function capture(page, testInfo, name) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
}

test('learning page loads real dictionaries without horizontal overflow', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('#load-status')).toHaveText('词库已就绪');
  await expect(page.locator('#word')).not.toBeEmpty();
  await expect(page.locator('.topbar #open-star-network')).toHaveAttribute('href', 'star-map.html');
  const topbarCheck = await page.evaluate(() => {
    const link = document.getElementById('open-star-network');
    const theme = document.getElementById('theme-toggle');
    const textMid = el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const rect = range.getBoundingClientRect();
      return rect.top + rect.height / 2;
    };
    return {
      decoration: getComputedStyle(link).textDecorationLine,
      midDiff: Math.abs(textMid(link) - textMid(theme)),
    };
  });
  expect(topbarCheck.decoration).toBe('none');
  expect(topbarCheck.midDiff).toBeLessThanOrEqual(1.5);
  await expect(page.locator('#open-three-preview')).toHaveCount(0);
  await capture(page, testInfo, 'learning-page');
  expect(errors).toEqual([]);
});

test('star map renders concrete links and filters without removing nodes', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/star-map.html?view=flat');
  await expect(page.locator('#library-status')).toContainText('全部词库');
  await expect(page.locator('#network-empty')).toBeVisible();
  // All writes stay inside this test's isolated browser context.
  await page.evaluate(async () => {
    const model = await import('./src/star-map.mjs');
    const store = await (await import('./src/star-map-store.mjs')).openStarMapStore();
    try {
      const record = await store.read();
      await store.commit(record.headRevisionId, graph => model.addStarLink(graph,
        { source: 'cet6', word: 'vigorous', translations: [{ translation: '精力充沛的', type: 'adj.' }] },
        { source: 'toefl', word: 'energetic', translations: [{ translation: '有活力的', type: 'adj.' }] },
        'type:synonym', 'link:browser-smoke'));
    } finally { store.close(); }
  });
  await page.locator('.stage-menu summary').click();
  await page.locator('#refresh-network').click();
  await expect(page.locator('#group-count')).toHaveText('2');
  await expect(page.locator('#link-count')).toHaveText('1');
  await expect(page.locator('.network-node')).toHaveCount(2);
  await expect(page.locator('.network-edge')).toHaveCount(1);
  await page.locator('#sidebar-toggle').click();
  await page.locator('#types-none').click();
  await expect(page.locator('.network-edge')).toHaveCount(0);
  await expect(page.locator('.network-node')).toHaveCount(2);
  await page.locator('#types-all').click();
  await expect(page.locator('.network-edge')).toHaveCount(1);
  await page.locator('#fit-network').click();
  await capture(page, testInfo, 'star-map');
  expect(errors).toEqual([]);
});
