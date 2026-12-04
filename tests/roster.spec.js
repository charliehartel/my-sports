// Roster tab (a simple list: name, position, experience) and player pages (photo, bio, draft, contract, stats).
const { test, expect, ready } = require('./helpers');

test('Cavaliers roster: a simple list, last tab, each name opens a player page', async ({ page }) => {
  await page.goto('/#/t/nba/5/roster');
  await ready(page, 'table.roster');
  await expect(page.locator('.tab').last()).toHaveText('Roster');
  await expect(page.locator('.tab[aria-selected="true"]')).toHaveText('Roster');
  await expect(page.locator('table.roster thead th')).toHaveText(['Player', 'Pos', 'Experience']);
  const rows = page.locator('table.roster tbody tr:not(.divider)');
  expect(await rows.count()).toBeGreaterThanOrEqual(12);
  expect(await page.locator('table.roster tr.divider').allTextContents()).toEqual(expect.arrayContaining([expect.stringMatching(/^Guards · \d+$/)]));
  for (const exp of await rows.locator('td:nth-child(3)').allTextContents()) expect(exp).toMatch(/^(Rookie|\d+ years?|)$/);
  // no stats, bios or contracts on the list itself
  await expect(page.locator('table.roster')).not.toContainText('$');
  await page.locator('table.roster', { hasText: 'Jarrett Allen' }).locator('a.plink', { hasText: 'Jarrett Allen' }).click();
  await expect(page).toHaveURL(/#\/p\/nba\/4066328$/);
  await ready(page, '.player-hero');
  await expect(page.locator('.player-hero .tname')).toHaveText('Jarrett Allen');
  await expect(page.locator('.player-hero')).toContainText('Cleveland Cavaliers');
  // the photo (images are blocked in tests, so its src is removed after the failed load)
  await expect(page.locator('.player-hero img.pphoto')).toHaveCount(1);
  const facts = page.locator('.pfacts');
  await expect(facts.locator('dt')).toContainText(['Age', 'Height / weight', 'College', 'Experience', 'Draft', 'Contract']);
  await expect(facts).toContainText(/2017: Rd 1, Pk 22/);
  await expect(facts).toContainText(/\$[\d.]+M this season( · (final year|\d+ years left))?/);
  // this season's key stats with league ranks, recent games and career tables
  expect(await page.locator('.tile').count()).toBeGreaterThanOrEqual(3);
  await expect(page.locator('.tile .rk').first()).toHaveText(/^(T-)?\d+(st|nd|rd|th)$/);
  await expect(page.locator('h2.sec', { hasText: /^Last \d+ games$/ })).toHaveCount(1);
  await expect(page.locator('tr.total td').first()).toHaveText('Career');
  // a recent game opens the game page; the back link returns to the roster
  await page.locator('section', { has: page.locator('h2', { hasText: /^Last/ }) }).locator('a.plink').first().click();
  await expect(page).toHaveURL(/#\/g\/nba\/\d+/);
  await page.goBack();
  await ready(page, '.player-hero');
  await page.locator('a.back').click();
  await expect(page).toHaveURL(/#\/t\/nba\/5\/roster$/);
});

// Every sport with a Roster tab: the list opens a player page with a bio and stats.
const SPORTS = [
  { name: 'NFL Browns', url: '/#/t/nfl/5/roster', group: 'Quarterbacks', exp: 'Experience' },
  { name: 'NHL Sharks', url: '/?view=bayarea#/t/nhl/18/roster', group: 'Centers', exp: 'Experience' },
  { name: 'MLB Guardians', url: '/#/t/mlb/5/roster', group: 'Infielders', exp: 'Experience' },
  { name: 'WNBA Valkyries', url: '/?view=bayarea#/t/wnba/129689/roster', group: 'Guards', exp: 'Experience' },
  { name: 'College football Stanford', url: '/?view=bayarea#/t/college-football/24/roster', group: 'Quarterbacks', exp: 'Class' },
  { name: 'MLS Earthquakes', url: '/?view=bayarea#/t/usa.1/191/roster', group: 'Forwards', exp: 'Age' },
];
for (const s of SPORTS) {
  test(`${s.name}: roster list and a player page`, async ({ page }) => {
    await page.goto(s.url);
    await ready(page, 'table.roster');
    await expect(page.locator('table.roster thead th').last()).toHaveText(s.exp);
    expect(await page.locator('table.roster a.plink').count()).toBeGreaterThanOrEqual(12);
    // the first player listed under the group
    const names = await page.locator('table.roster tbody tr').evaluateAll((trs, group) => {
      const out = []; let inGroup = false;
      for (const tr of trs) {
        if (tr.classList.contains('divider')) { inGroup = tr.textContent.startsWith(group + ' ·'); continue; }
        if (inGroup) out.push(tr.querySelector('a.plink').getAttribute('href'));
      }
      return out;
    }, s.group);
    expect(names.length).toBeGreaterThan(0);
    await page.goto(s.url.replace(/#.*/, names[0]));
    await ready(page, '.player-hero');
    await expect(page.locator('.pfacts dt').first()).toBeVisible();
    await expect(page.locator('.err')).toHaveCount(0);
    expect(await page.locator('table.pstats').count() + await page.locator('.tile').count()).toBeGreaterThan(0);
  });
}

test('box score names open player pages', async ({ page }) => {
  await page.goto('/#/t/nba/5/schedule');
  await ready(page, '.srow');
  if (!(await page.locator('.srow .wl').count())) await page.selectOption('[data-season]', { index: 1 });
  await page.locator('.srow', { has: page.locator('.wl') }).first().click();
  await ready(page, '.panel .box');
  const link = page.locator('.panel .box td.pl a.plink').first();
  const name = await link.textContent();
  await link.click();
  await expect(page).toHaveURL(/#\/p\/nba\/\d+$/);
  await ready(page, '.player-hero');
  // the box score shows the short name ("D. Mitchell"); the page shows the full one
  const last = name.trim().split(' ').pop();
  await expect(page.locator('.player-hero .tname')).toContainText(last);
});

test('team stats names open player pages', async ({ page }) => {
  await page.goto('/#/t/nba/5/stats');
  await ready(page, '.ptable');
  await page.locator('.ptable td.pl a.plink').first().click();
  await expect(page).toHaveURL(/#\/p\/nba\/\d+$/);
  await ready(page, '.player-hero');
});

test('a failed refresh keeps the last good player page and says ESPN is delayed', async ({ page }) => {
  await page.goto('/#/p/nba/4066328');
  await ready(page, '.player-hero');
  const tables = await page.locator('table.pstats').count();
  await page.evaluate(() => { for (const c of Object.values(playerCaches)) for (const e of c.values()) e.at -= 2 * H; });
  await page.route(/athletes\/4066328/, r => r.fulfill({ status: 503, body: '' }));
  await page.locator('#refresh').click();
  await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
  await expect(page.locator('.player-hero .tname')).toHaveText('Jarrett Allen');
  await expect(page.locator('table.pstats')).toHaveCount(tables);
});

test('a failed roster refresh keeps the last good roster and says ESPN is delayed', async ({ page }) => {
  await page.goto('/#/t/nba/5/roster');
  await ready(page, 'table.roster');
  const before = await page.locator('table.roster a.plink').count();
  await page.evaluate(() => { for (const e of rosterCache.values()) e.at -= 7 * H; });
  await page.route(/\/teams\/5\/roster/, r => r.fulfill({ status: 503, body: '' }));
  await page.locator('.tab', { hasText: 'Schedule' }).click();
  await ready(page, '.srow');
  await page.locator('.tab', { hasText: 'Roster' }).click();
  await ready(page, 'table.roster');
  await expect(page.locator('table.roster a.plink')).toHaveCount(before);
  await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
});

test('roster and player data shaping', async ({ page }) => {
  await page.route(/site\.api\.espn\.com/, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"events":[]}' }));
  await page.goto('/#/');
  await page.waitForFunction(() => typeof playerGames === 'function');
  const r = await page.evaluate(() => ({
    exp: [fmtExperience({ years: 0 }, 'years'), fmtExperience({ years: 1 }, 'years'), fmtExperience({ years: 7 }, 'years'),
      fmtExperience({ classYear: 'Junior' }, 'class'), fmtExperience({ age: 24 }, 'age'), fmtExperience({ years: null }, 'years')],
    contract: [fmtContract({ salary: 28e6, yearsRemaining: 3 }), fmtContract({ salary: 950e3, yearsRemaining: 1 }), fmtContract({ salary: 0 })],
    dob: playerDOB('21/4/1998').toISOString().slice(0, 10),
    statuses: normalizeRoster({ athletes: [{ position: 'offense', items: [{ id: 1, displayName: 'A' }] },
      { position: 'injuredReserveOrOut', items: [{ id: 2, displayName: 'B' }] }] }).map(p => p.listStatus),
    games: playerGames({ labels: ['PTS'], events: {
      a: { gameDate: '2026-11-01T00:00Z', atVs: 'vs', opponent: { abbreviation: 'CHI' }, gameResult: 'W', score: '1-0' },
      b: { gameDate: '2026-11-03T00:00Z', atVs: '@', opponent: { abbreviation: 'NYK' }, gameResult: 'L', score: '0-1' },
      p: { gameDate: '2026-10-01T00:00Z', atVs: '@', opponent: { abbreviation: 'BOS' } } },
      seasonTypes: [{ displayName: '2026-27 Regular Season', categories: [{ type: 'event', events: [{ eventId: 'a', stats: ['10'] }, { eventId: 'b', stats: ['20'] }] }] },
        { displayName: '2026-27 Preseason', categories: [{ type: 'event', events: [{ eventId: 'p', stats: ['5'] }] }] }] }).games.map(g => [g.id, g.opp, g.stats[0]]),
    undrafted: [playerBio('nba', { athlete: { id: 1, displayName: 'X' } }).draft, playerBio('mlb', { athlete: { id: 1, displayName: 'X' } }).draft],
  }));
  expect(r.exp).toEqual(['Rookie', '1 year', '7 years', 'Junior', 'Age 24', '']);
  expect(r.contract).toEqual(['$28M this season · 3 years left', '$950K this season · final year', '']);
  expect(r.dob).toMatch(/^1998-04-2[01]$/);
  expect(r.statuses).toEqual(['', 'Injured reserve / out']);
  expect(r.games).toEqual([['b', 'NYK', '20'], ['a', 'CHI', '10']]);
  expect(r.undrafted).toEqual(['Undrafted', '']);
});
