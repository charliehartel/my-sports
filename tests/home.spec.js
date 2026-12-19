const { test, expect, ready } = require('./helpers');

test('home screen shows team quick links, game sections and Bay Area TV badges', async ({ page }) => {
  await page.goto('/#/');
  await ready(page, '.quick');
  await expect(page.locator('#app .loading')).toHaveCount(0);
  await expect(page.locator('.qteam')).toHaveCount(3);
  await expect(page.locator('.qteam')).toHaveText([/Cavaliers/, /Browns/, /Guardians/]);
  await expect(page.locator('h2.sec', { hasText: 'Next 7 days' })).toBeVisible();
  // Today shows unless a game is live and nothing else is on today (the live game is today's)
  if (!(await page.locator('h2.sec', { hasText: 'Live now' }).count())) await expect(page.locator('h2.sec', { hasText: 'Today' })).toBeVisible();
  // "Last 36 hours" has its own section unless both it and Today are empty, which show one line instead
  if (!(await page.locator('h2.sec', { hasText: 'Last 36 hours' }).count())) await expect(page.locator('.empty.slim')).toHaveText('No games today or in the last 36 hours.');
  await expect(page.locator('.err')).toHaveCount(0); // no "couldn't load" banners
  // every game card has a Bay Area TV badge
  const cards = await page.locator('.card').count();
  if (cards) expect(await page.locator('.card .bay').count()).toBe(cards);
});

test('quick link opens the team page', async ({ page }) => {
  await page.goto('/#/');
  await ready(page, '.qteam');
  await page.locator('.qteam', { hasText: 'Browns' }).click();
  await expect(page).toHaveURL(/#\/t\/nfl\/5$/);
  await expect(page.locator('.team-hero')).toContainText('Cleveland Browns');
});

test('team filter shows only that team', async ({ page }) => {
  await page.goto('/#/');
  await ready(page, '.chips');
  await expect(page.locator('#app .loading')).toHaveCount(0);
  await page.locator('[data-filter="cavs"]').click();
  // the league name only (a WIN badge can follow it)
  for (const lg of await page.locator('.card .lg').evaluateAll(els => els.map(e => e.firstChild?.textContent || ''))) expect(lg).toBe('NBA');
  await page.locator('[data-filter="all"]').click();
});

test('tapping a logo on a game card opens that team, not the game', async ({ page }) => {
  await page.goto('/#/');
  await ready(page, '.chips');
  await expect(page.locator('#app .loading')).toHaveCount(0);
  const logo = page.locator('.card .tlink').first();
  test.skip(!(await logo.count()), 'no games in the home screen windows right now');
  await logo.click();
  await expect(page).toHaveURL(/#\/t\/(nba|nfl|mlb)\/\d+/);
  await ready(page, '.team-hero');
});

// A live game is today's game: with nothing else on today, the home page doesn't also say "No games today"
test('a live game and nothing else today: no empty Today section', async ({ page }) => {
  const NOW = new Date('2026-12-18T00:46:00Z'); // 4:46 PM Pacific
  const CAVS = { id:'5', abbreviation:'CLE', displayName:'Cleveland Cavaliers' }, BULLS = { id:'4', abbreviation:'CHI', displayName:'Chicago Bulls' };
  const game = (id, state, date) => ({ id, date, season:{ year:2027, type:2 }, competitions:[{ date,
    status:{ period:2, type:{ state, completed:false, shortDetail:state === 'in' ? '10:31 - 2nd' : 'Scheduled' } },
    competitors:[{ team:CAVS, homeAway:'home', score:state === 'in' ? '27' : '' }, { team:BULLS, homeAway:'away', score:state === 'in' ? '33' : '' }] }] });
  let events = [game('401800101', 'in', '2026-12-18T00:10:00Z')];
  await page.clock.install({ time:NOW });
  await page.route(/^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//, route => route.fulfill({ json:{ events:[] } }));
  await page.route(/\/nba\/scoreboard/, route => route.fulfill({ json:{ events } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route(/raw\.githubusercontent\.com\/.*news\.json/, route => route.fulfill({ json:{ items:[], sources:[] } }));
  await page.goto('/#/');
  await expect(page.locator('#app .loading')).toHaveCount(0);
  await expect(page.locator('h2.sec', { hasText: 'Live now' })).toBeVisible();
  await expect(page.locator('h2.sec', { hasText: 'Today' })).toHaveCount(0);
  await expect(page.locator('#app')).not.toContainText('No games today');
  await expect(page.locator('h2.sec', { hasText: 'Last 36 hours' })).toBeVisible();

  // another game later today still gets its Today section
  events = [...events, game('401800102', 'pre', '2026-12-18T03:30:00Z')];
  await page.reload();
  await expect(page.locator('#app .loading')).toHaveCount(0);
  await expect(page.locator('h2.sec', { hasText: 'Today' })).toBeVisible();
});
