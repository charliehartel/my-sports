// Holiday themes: Christmas on December 25, by the viewer's own date.
const { test, expect, ready } = require('./helpers');

test('Christmas theme on December 25: a green header with lights, a tree and gifts scene that hides for the day, and snow', async ({ page }) => {
  await page.clock.install({ time: '2026-12-25T09:30:00-08:00' }); // the tests' browsers run on Pacific time
  await page.goto('/#/');
  await ready(page, '.qteam');
  await expect(page.locator('html')).toHaveAttribute('data-holiday', 'christmas');
  await expect(page.locator('.holiday-scene')).toContainText('Merry Christmas');
  await expect(page.locator('.holiday-scene .xmas-tree .star')).toHaveCount(1);
  expect(await page.locator('.holiday-scene .xmas-gifts .gift').count()).toBe(4);
  expect(await page.locator('header.top .xmas-lights i').count()).toBeGreaterThan(30);
  expect(await page.locator('header.top').evaluate(el => getComputedStyle(el).backgroundImage)).toContain('gradient');
  expect(await page.locator('.holiday-layer .flake').count()).toBeGreaterThan(10);
  expect(await page.locator('.brand .dot').evaluate(el => getComputedStyle(el, '::before').content)).toBe('"🎄"');
  expect(await page.locator('.brand .dot').evaluate(el => getComputedStyle(el).backgroundImage)).toBe('none'); // not the region's colors behind it
  // snow never blocks a tap
  expect(await page.locator('.holiday-layer').evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');
  // hidden for today, still hidden after a reload, the snow stays
  await page.locator('.holiday-hide').click();
  await expect(page.locator('.holiday-scene')).toHaveCount(0);
  await page.reload();
  await ready(page, '.qteam');
  await expect(page.locator('html')).toHaveAttribute('data-holiday', 'christmas');
  await expect(page.locator('.holiday-scene')).toHaveCount(0);
  await expect(page.locator('.holiday-layer')).toHaveCount(1);
});

test('no holiday theme on other days, and it switches itself on at midnight', async ({ page }) => {
  await page.clock.install({ time: '2026-12-24T23:59:30-08:00' });
  await page.goto('/#/');
  await ready(page, '.qteam');
  await expect(page.locator('html')).not.toHaveAttribute('data-holiday', /./);
  await expect(page.locator('.holiday-scene, .holiday-layer, .xmas-lights')).toHaveCount(0);
  await page.clock.runFor(60_000); // past midnight into Christmas
  await expect(page.locator('html')).toHaveAttribute('data-holiday', 'christmas');
  await expect(page.locator('.holiday-scene')).toBeVisible();
});

test('?holiday= previews or hides a holiday theme on any day', async ({ page }) => {
  await page.clock.install({ time: '2026-07-04T12:00:00-07:00' });
  const r = await (async () => {
    await page.goto('/#/');
    await ready(page, '.qteam');
    return page.evaluate(() => ({
      xmas: holidayFor(new Date(2026, 11, 25), '')?.key, eve: holidayFor(new Date(2026, 11, 24), ''),
      preview: holidayFor(new Date(2026, 6, 4), '?holiday=christmas')?.key, off: holidayFor(new Date(2026, 11, 25), '?holiday=off'),
    }));
  })();
  expect(r).toEqual({ xmas: 'christmas', eve: null, preview: 'christmas', off: null });
  await page.goto('/?holiday=christmas#/');
  await ready(page, '.qteam');
  await expect(page.locator('html')).toHaveAttribute('data-holiday', 'christmas');
});
