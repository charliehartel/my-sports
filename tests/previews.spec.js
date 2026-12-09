// Basketball and football previews: injury report with stats, leaders with league ranks, streaks, milestones.
const { test, expect, ready } = require('./helpers');

test('NHL preview compares recent form, streaks, and ranked team stats', async ({ page }) => {
  const id = '401892893', date = '2026-12-10T02:30:00Z';
  const sharks = { id:'18', abbreviation:'SJ', displayName:'San Jose Sharks' };
  const kings = { id:'8', abbreviation:'LA', displayName:'Los Angeles Kings' };
  const recent = (id, gameDate, gameResult, { home = false, shootout = false } = {}) => ({
    id, gameDate, gameResult, score:shootout ? '4-3 SO' : '4-1', homeTeamId:'8', awayTeamId:'18',
    homeTeamScore:(home === (gameResult === 'W')) ? '4' : '1',
    awayTeamScore:(home === (gameResult === 'W')) ? (shootout ? '3' : '1') : '4',
    atVs:home ? 'vs' : '@', opponent:{ abbreviation:home ? 'SJ' : 'LA' },
  });
  const teamBox = (team, avgGoals, avgGoalsAgainst, powerPlayPct) => ({ team, statistics:Object.entries({ avgGoals, avgGoalsAgainst, powerPlayPct })
    .map(([name, displayValue]) => ({ name, displayValue })) });
  await page.setViewportSize({ width:320, height:800 });
  await page.route(/^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//, route => route.fulfill({ json:{} }));
  await page.route(/\/nhl\/summary\?event=401892893$/, route => route.fulfill({ json:{
    header:{ id, season:{ year:2027, type:2 }, competitions:[{ date, status:{ type:{ state:'pre', name:'STATUS_SCHEDULED' } },
      competitors:[{ team:kings, homeAway:'home' }, { team:sharks, homeAway:'away' }] }] },
    boxscore:{ teams:[teamBox(kings,'2.93','3.22','22.6%'), teamBox(sharks,'2.65','3.82','21.7')] },
    lastFiveGames:[
      { team:kings, events:['01','02','03','04','05'].map(day => recent(day, `2026-12-${day}T02:00:00Z`, 'W', { home:true })) },
      { team:sharks, events:[
        recent('oldest','2026-12-01','L'), recent('latest','2026-12-08','L', { shootout:true }),
        recent('older','2026-12-02','L'), recent('before','2026-12-04','W'), recent('win','2026-12-05','W'),
        recent('latest','2026-12-08','L', { shootout:true }), recent(id,date,'W'), recent('future','2026-12-11','W'),
      ] },
    ],
  } }));
  const sortedRanks = { 18:'18th', 8:'14th' };
  await page.route(/\/nhl\/seasons\/2027\/types\/2\/teams\/(18|8)\/statistics$/, route => {
    const teamId = route.request().url().split('/').at(-2);
    return route.fulfill({ json:{ splits:{ categories:[{ stats:[{ name:'powerPlayPct',
      displayValue:teamId === '18' ? '21.7' : '22.6', rankDisplayValue:sortedRanks[teamId] }] }] } } });
  });
  await page.goto(`/?view=bayarea#/g/nhl/${id}`);
  const matchup = page.locator('.preview-matchup');
  await expect(matchup.getByRole('heading')).toHaveText('Team matchup');
  await expect(matchup.locator('.teamhead')).toHaveText(['San Jose Sharks', 'Los Angeles Kings']);
  await expect(matchup.locator('.matchup-record b')).toHaveText(['2 W · 2 L · 1 OTL', '5 W']);
  await expect(matchup.locator('.matchup-streak')).toHaveText(['Lost last game', 'Won 5+ straight']);
  await expect(matchup.getByRole('link', { name:/Shootout loss · 3–4 SO/ })).toHaveAttribute('href', '#/g/nhl/latest');
  await expect(matchup.locator('.matchup-results').first().locator('a')).toHaveText(['OTL','W','W','L','L']);
  await expect(matchup.getByRole('row', { name:/Goals allowed/ })).toContainText('3.82');
  await expect(matchup.getByRole('row', { name:/Power play/ }).locator('td b')).toHaveText(['21.7%', '22.6%']);
  await expect(matchup.getByRole('row', { name:/Power play/ }).locator('td .small')).toHaveText(['18th in NHL', '14th in NHL']);
  expect(await matchup.evaluate(el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth)).toBe(true);
});

for (const [league, id, rankLeague] of [['nba', '9', 'NBA'], ['nfl', '25', 'NFL'], ['college-football', '24', 'FBS']]) {
  test(`${league} preview: leaders with league ranks and streaks`, async ({ page }) => {
    await page.goto(`/?view=bayarea#/t/${league}/${id}/schedule`);
    await ready(page, '.srow');
    const next = page.locator('.schedcols section').first().locator('.srow').first();
    test.skip(!(await next.count()), 'no upcoming games (offseason)');
    await next.click();
    await ready(page, '.score-hero');
    await expect(page.locator('.tab')).toHaveText(['Preview']);
    const box = title => page.locator('.panel .box', { has: page.locator('h3', { hasText: new RegExp('^' + title) }) });
    await expect(box('Season leaders').locator('.lrk').first()).toHaveText(new RegExp(`in ${rankLeague}$`), { timeout: 60_000 });
    await expect(box('Streaks')).not.toContainText('Checking recent games', { timeout: 60_000 });
    // injured players carry their season numbers (college teams don't publish injury reports)
    if (await box('Injury report').count()) await expect(box('Injury report')).toContainText(/on team in|No stats this season/, { timeout: 60_000 });
    if (league !== 'college-football') await expect(box('Milestones')).not.toContainText('Checking career totals', { timeout: 60_000 });
  });
}
