// The leagues menu (☰) and league pages: schedule, standings, and league-wide stats with advanced stats.
const { test, expect, ready } = require('./helpers');

const MENU = ['My teams', 'NFL', 'NBA', 'NHL', 'MLB', 'WNBA', 'PWHL', 'College Football', 'MLS', 'NWSL', 'Change log'];

test('the ☰ menu opens on the left, lists the leagues, and closes', async ({ page }) => {
  await page.goto('/#/');
  await ready(page, '.qteam');
  const drawer = page.locator('#drawer');
  await expect(drawer).not.toBeInViewport();
  await page.click('#menu-btn');
  await expect(page.locator('#menu-btn')).toHaveAttribute('aria-expanded', 'true');
  await expect(drawer).toBeInViewport();
  const box = await drawer.boundingBox();
  expect(box.x).toBeLessThanOrEqual(1);
  await expect(page.locator('#league-list .lname')).toHaveText(MENU);
  await page.keyboard.press('Escape');
  await expect(drawer).not.toBeInViewport();
  await page.click('#menu-btn');
  await page.locator('#scrim').click({ position: { x: 900, y: 400 } });
  await expect(drawer).not.toBeInViewport();
  await page.click('#menu-btn');
  await page.locator('#league-list a[data-league="nba"]').click();
  await expect(page).toHaveURL(/#\/l\/nba$/);
  await expect(drawer).not.toBeInViewport();
  await ready(page, '.boardnav');
  await expect(page.locator('.tab')).toHaveText(['Schedule', 'Standings', 'Team Stats', 'Player Stats']);
  await expect(page.locator('.league-hero .tname')).toHaveText('NBA');
  await expect(page).toHaveTitle('NBA · My Sports');
});

for (const [league, name] of [['nfl', 'NFL'], ['nba', 'NBA'], ['nhl', 'NHL'], ['mlb', 'MLB'], ['wnba', 'WNBA'], ['college-football', 'College Football'], ['usa.1', 'MLS'], ['usa.nwsl', 'NWSL']]) {
  test(`${name}: schedule, standings and stats tabs load`, async ({ page }) => {
    await page.goto(`/#/l/${league}`);
    await ready(page, '.boardnav');
    await expect(page.locator('.err')).toHaveCount(0);
    expect(await page.locator('.boardlabel').textContent()).not.toBe('');
    expect(await page.locator('.card').count() + await page.locator('.empty').count()).toBeGreaterThan(0);
    // the previous game day or week
    const prev = page.locator('.boardnav [data-lnav]').first();
    if (await prev.isEnabled()) {
      const before = await page.locator('.boardlabel').textContent();
      await prev.click();
      await expect(page.locator('.boardlabel')).not.toHaveText(before);
      expect(await page.locator('.card').count() + await page.locator('.empty').count()).toBeGreaterThan(0);
    }
    await page.locator('.tab', { hasText: 'Standings' }).click();
    await ready(page, 'table.stand');
    await expect(page.locator('table.stand tr.me')).toHaveCount(0);
    expect(await page.locator('table.stand tbody tr').count()).toBeGreaterThanOrEqual(8);
    await page.locator('.tab', { hasText: 'Player Stats' }).click();
    await expect(page).toHaveURL(new RegExp(`#/l/${league.replace('.', '\\.')}/players$`));
    await ready(page, 'table.lstats');
    await expect(page.locator('table.lstats thead th').first()).toContainText('Player');
    expect(await page.locator('table.lstats tbody tr').count()).toBeGreaterThanOrEqual(10);
    await page.locator('.tab', { hasText: 'Team Stats' }).click();
    await expect(page.locator('.tab[aria-selected="true"]')).toHaveText('Team Stats');
    await ready(page, 'table.lstats');
    await expect(page.locator('table.lstats thead th').first()).toContainText('Team');
    expect(await page.locator('table.lstats tbody tr').count()).toBeGreaterThanOrEqual(8);
    await expect(page.locator('table.lstats td.pl a.tlink').first()).toHaveAttribute('href', new RegExp(`#/t/${league.replace('.', '\\.')}/\\d+`));
  });
}

const numbers = async (page, col) => (await page.locator(`table.lstats tbody tr td:nth-child(${col})`).allTextContents())
  .map(x => parseFloat(x.replace(/,/g, ''))).filter(n => !Number.isNaN(n));

test('NBA stats: players sort by any column, advanced shooting and team ratings', async ({ page }) => {
  await page.goto('/#/l/nba/players');
  await ready(page, 'table.lstats');
  await expect(page.locator('[data-lcat]')).toContainText(['Offense', 'General', 'Defense', 'Shooting', 'Playmaking']);
  // default: points per game, most first
  const ptsCol = await page.locator('table.lstats thead th').evaluateAll(ths => ths.findIndex(th => th.textContent.trim().startsWith('PTS'))) + 1;
  let v = await numbers(page, ptsCol);
  expect(v.length).toBe(50);
  expect(v).toEqual([...v].sort((a, b) => b - a));
  await page.locator('table.lstats thead th', { hasText: /^AST/ }).first().locator('button').click();
  const astCol = await page.locator('table.lstats thead th').evaluateAll(ths => ths.findIndex(th => th.getAttribute('aria-sort') !== 'none')) + 1;
  v = await numbers(page, astCol);
  expect(v).toEqual([...v].sort((a, b) => b - a));
  // show everyone
  await page.click('[data-lall]');
  expect(await page.locator('table.lstats tbody tr').count()).toBeGreaterThan(50);
  // advanced: true shooting between 40% and 80%
  await page.click('[data-lcat="adv-shooting"]');
  await ready(page, 'table.lstats');
  await expect(page.locator('table.lstats thead th')).toContainText(['GP', 'TS%', 'eFG%', '3PAr', 'FTr', 'PTS/36']);
  for (const ts of (await numbers(page, 3)).slice(0, 20)) { expect(ts).toBeGreaterThan(40); expect(ts).toBeLessThan(80); }
  await expect(page.locator('.note')).toContainText('TS%');
  // a player opens the player page
  await page.locator('table.lstats a.plink').first().click();
  await expect(page).toHaveURL(/#\/p\/nba\/\d+$/);
  await ready(page, '.player-hero');
  await page.goBack();
  await ready(page, 'table.lstats');
  // teams: offensive and defensive rating, net = ORtg − DRtg, pace
  await page.locator('.tab', { hasText: 'Team Stats' }).click();
  await ready(page, 'table.lstats');
  await page.click('[data-lcat="adv-ratings"]');
  await expect(page.locator('table.lstats tbody tr')).toHaveCount(30);
  const row = await page.locator('table.lstats tbody tr').first().locator('td').allTextContents();
  const [ortg, drtg, net, pace] = row.slice(2, 6).map(Number);
  expect(ortg).toBeGreaterThan(95); expect(ortg).toBeLessThan(135);
  expect(Math.abs(ortg - drtg - net)).toBeLessThan(0.11);
  expect(pace).toBeGreaterThan(90); expect(pace).toBeLessThan(110);
});

test('NFL, NHL and MLB: categories ask ESPN for their own qualified list; advanced stats calculate', async ({ page }) => {
  await page.goto('/#/l/nfl/players');
  await ready(page, 'table.lstats');
  await page.click('[data-lcat="rushing"]');
  await expect(page.locator('table.lstats thead th[aria-sort="descending"]')).toContainText('YDS');
  await page.click('[data-lcat="adv-passing"]');
  await expect(page.locator('table.lstats thead th')).toContainText(['ANY/A', 'NY/A', 'TD%', 'INT%', 'SACK%']);
  await page.goto('/#/l/nhl/players');
  await ready(page, 'table.lstats');
  await page.click('[data-lcat="adv-goalies"]');
  await expect(page.locator('table.lstats thead th')).toContainText(['GSAA', 'SA/GP', 'SV%']);
  // goals saved above average around zero across the league
  const gsaa = await numbers(page, 3);
  expect(Math.max(...gsaa)).toBeGreaterThan(0);
  expect(Math.min(...gsaa)).toBeLessThan(0);
  await page.goto('/#/l/mlb/players');
  await ready(page, 'table.lstats');
  await page.click('[data-lcat="pitching"]');
  // ERA: lowest first
  await expect(page.locator('table.lstats thead th[aria-sort="ascending"]')).toContainText('ERA');
  await page.click('[data-lcat="adv-pitching"]');
  await expect(page.locator('table.lstats thead th')).toContainText(['FIP', 'K/BB', 'K/9', 'BB/9', 'HR/9', 'H/9']);
});

test('a failed stats refresh keeps the last good table and says ESPN is delayed', async ({ page }) => {
  await page.goto('/#/l/nba/players');
  await ready(page, 'table.lstats');
  await page.evaluate(() => { for (const c of Object.values(leagueCaches)) for (const e of c.values()) e.at -= 2 * H; });
  await page.route(/statistics\/byathlete/, r => r.fulfill({ status: 503, body: '' }));
  await page.locator('.tab', { hasText: 'Schedule' }).click();
  await ready(page, '.boardnav');
  await page.locator('.tab', { hasText: 'Player Stats' }).click();
  await ready(page, 'table.lstats');
  await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
  expect(await page.locator('table.lstats tbody tr').count()).toBe(50);
});

test('league data shaping', async ({ page }) => {
  await page.route(/site\.api\.espn\.com/, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"events":[]}' }));
  await page.goto('/#/');
  await page.waitForFunction(() => typeof boardNav === 'function');
  const r = await page.evaluate(() => {
    const day = boardNav('nba', { day: { date: '2026-12-04' }, leagues: [{ calendar: ['2026-12-01T08:00Z', '2026-12-03T08:00Z', '2026-12-04T08:00Z', '2026-12-06T08:00Z'] }] });
    const week = boardNav('nfl', { season: { type: 2 }, week: { number: 18 }, leagues: [{ calendar: [
      { label: 'Regular Season', value: '2', entries: [{ label: 'Week 17', value: '17' }, { label: 'Week 18', value: '18' }] },
      { label: 'Postseason', value: '3', entries: [{ label: 'Wild Card', value: '1' }] }, { label: 'Off Season', value: '4' }] }] });
    const t = leagueStatTable({ categories: [{ name: 'offensive', displayName: 'Own Offensive', names: ['avgPoints', 'points'], labels: ['PTS', 'PTS'] }, { name: 'offensive', displayName: 'Opponent Offensive' }],
      teams: [{ team: { id: 5, displayName: 'Cavs' }, categories: [{ name: 'offensive', values: [118, 2600], totals: ['118.0', '2,600'] }, { name: 'offensive', values: [110, 2400], totals: ['110.0', '2,400'] }] }] }, 'teams');
    const labels = cats => statDefs(cats)[0].cols.map(c => c.label);
    const reb = labels([{ name: 'general', names: ['totalRebounds', 'avgRebounds', 'rebounds'], labels: ['REB', 'REB', 'REB'] }]);
    const ret = labels([{ name: 'punting', names: ['puntReturnYards', 'puntYards', 'avgPuntReturnYards', 'grossAvgPuntYards'], labels: ['YDS', 'YDS', 'AVG', 'AVG'] }]);
    const pct = [labels([{ name: 'offensive', names: ['powerPlayGoals', 'powerPlayPct'], labels: ['PPG', 'PCT'] }]),
      labels([{ name: 'defensive', names: ['penaltyKillPct', 'savePct'], labels: ['PCT', 'SV%'] }])];
    return { day: [day.label, day.prev, day.next], week: [week.label, week.prev, week.next], cols: t.defs[0].cols.map(c => c.label), reb, ret, pct,
      own: t.rows[0].vals['offensive.avgPoints'].v, opp: t.rows[0].vals['opp.offensive.avgPoints'].v, innings: innings(6.2) };
  });
  expect(r.day[1]).toEqual({ day: '20261203' });
  expect(r.day[2]).toEqual({ day: '20261206' });
  expect(r.week).toEqual(['Week 18', { type: '2', week: '17', label: 'Week 17' }, { type: '3', week: '1', label: 'Wild Card' }]);
  expect(r.cols).toEqual(['PTS', 'PTS TOT']);
  expect(r.reb).toEqual(['REB TOT', 'REB']); // the per-game keeps the label; a second total of the same stat is dropped
  expect(r.ret).toEqual(['PR YDS', 'YDS', 'PR AVG', 'AVG']); // different stats under one label are told apart
  expect(r.pct).toEqual([['PPG', 'PP%'], ['PK%', 'SV%']]); // hockey's two "PCT" columns say which is which
  expect([r.own, r.opp]).toEqual([118, 110]);
  expect(r.innings).toBeCloseTo(6.667, 2);
});

test('college football stats: FBS players from ESPN\'s leader lists, with advanced passing', async ({ page }) => {
  await page.goto('/#/l/college-football/players');
  await ready(page, 'table.lstats');
  await expect(page.locator('[data-lcat]').first()).toHaveText('Passing');
  await expect(page.locator('table.lstats thead th[aria-sort="descending"]')).toContainText('YDS');
  // FCS teams (Lehigh, Western Illinois) are left out
  for (const t of await page.locator('table.lstats td.pl .pos').allTextContents()) expect(t).not.toMatch(/^(LEH|WIU)\b/);
  await page.click('[data-lcat="rushing"]');
  expect(await page.locator('table.lstats tbody tr').count()).toBeGreaterThanOrEqual(20);
  await page.click('[data-lcat="adv-passing"]');
  const anya = (await page.locator('table.lstats tbody tr td:nth-child(3)').allTextContents()).map(Number).filter(Number.isFinite);
  expect(anya.length).toBeGreaterThan(10);
  for (const x of anya) { expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(15); }
});

test('a player opened from league stats links back to them; league tabs fit a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/#/l/nba/players');
  await ready(page, 'table.lstats a.plink');
  await expect(page.locator('.tab')).toHaveText(['Schedule', 'Standings', 'Team Stats', 'Player Stats']);
  expect(await page.locator('.tabs').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.locator('.tab[aria-selected="true"] [data-short]').evaluate(el => getComputedStyle(el, '::after').content)).toBe('"Players"');
  await page.locator('table.lstats a.plink').first().click();
  await expect(page.locator('a.back')).toHaveText('← NBA player stats');
  await page.locator('a.back').click();
  await expect(page).toHaveURL(/#\/l\/nba\/players$/);
});

test('a game opened from a league schedule links back to it, on the same week', async ({ page }) => {
  await page.goto('/#/l/nfl/schedule');
  await ready(page, '.boardlabel');
  const thisWeek = await page.locator('.boardlabel').textContent();
  await page.locator('[data-lnav]', { hasText: 'Previous' }).click();
  await expect(page.locator('.boardlabel')).not.toHaveText(thisWeek);
  await ready(page, 'a.card');
  const week = await page.locator('.boardlabel').textContent();
  await page.locator('a.card').first().click();
  await ready(page, '.score-hero');
  await expect(page.locator('a.back')).toHaveText('← NFL schedule');
  await page.locator('a.back').click();
  await expect(page).toHaveURL(/#\/l\/nfl\/schedule$/);
  await ready(page, 'a.card');
  await expect(page.locator('.boardlabel')).toHaveText(week);
});

test('a game\'s link back to the league schedule survives a reload', async ({ page }) => {
  await page.goto('/#/l/nba/schedule');
  await ready(page, '.boardlabel');
  const card = page.locator('a.card').first();
  if (!await card.count()) await page.locator('[data-lnav]', { hasText: 'Previous' }).click();
  await ready(page, 'a.card');
  await page.locator('a.card').first().click();
  await ready(page, '.score-hero');
  await expect(page.locator('a.back')).toHaveText('← NBA schedule');
  await page.reload();
  await ready(page, '.score-hero');
  await expect(page.locator('a.back')).toHaveText('← NBA schedule');
  await page.locator('a.back').click();
  await expect(page).toHaveURL(/#\/l\/nba\/schedule$/);
});

test('the ☰ menu ends with a Change log that lists why and what changed, newest first', async ({ page }) => {
  await page.goto('/#/');
  await ready(page, '.qteam');
  await page.click('#menu-btn');
  const item = page.locator('#league-list li').last().locator('a');
  await expect(item).toHaveText('Change log');
  await expect(item.locator('svg')).toHaveCount(1);
  await item.click();
  await expect(page).toHaveURL(/#\/changelog$/);
  await ready(page, '.clog');
  await expect(page.locator('.clog-hero .tname')).toHaveText('Change log');
  const first = page.locator('.clog').first();
  await expect(first.locator('.clog-why')).toContainText(/^Why\s+\S/);
  expect(await first.locator('.clog-what li').count()).toBeGreaterThan(0);
  // who made it
  await expect(page.locator('.clog').filter({ hasText: 'Team page banners' }).locator('.clog-by')).toHaveText('By Charlie'); // whoever opened the PR, not everyone who pushed to it
  await expect(page.locator('.clog').filter({ hasText: 'Chicago Fire, Sky and Stars' }).locator('.clog-by')).toHaveText('By Tim');
  // the data itself: dated, newest first, each with who, why and at least one change
  const bad = await page.evaluate(() => CHANGELOG.filter((e, i) => !/^\d{4}-\d{2}-\d{2}$/.test(e.date) || !e.title || !e.why || !e.changes?.length || !e.by?.length
    || (i && e.date > CHANGELOG[i - 1].date)).map(e => e.title));
  expect(bad).toEqual([]);
  await expect(page.locator('.clog')).toHaveCount(await page.evaluate(() => CHANGELOG.length));
  // the menu marks it as the current page
  await page.click('#menu-btn');
  await expect(page.locator('[data-changelog]')).toHaveAttribute('aria-current', 'true');
});
