const { test, expect } = require('@playwright/test');

const NOW = Date.parse('2026-12-04T21:00:00Z');
const game = (id, daysAgo, stats, event = {}) => ({ id:String(id), stats, event:{
  gameDate:new Date(NOW - daysAgo * 864e5).toISOString(), opponent:{ abbreviation:'OPP' }, gameResult:'W', ...event,
} });
function log(names, labels, games, exhibitions = []){
  const season = (displayName, rows) => ({ displayName, categories:[{
    type:'event', events:rows.map(({ id, stats }) => ({ eventId:id, stats })),
  }] });
  return { names, labels, events:Object.fromEntries([...games, ...exhibitions].map(g => [g.id, g.event])),
    seasonTypes:[season('Regular Season', games), season('Preseason', exhibitions)] };
}
async function openPlayer(page, league, data){
  await page.clock.setFixedTime(new Date(NOW));
  await page.route(/^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/athletes/42')) return route.fulfill({ json:{ athlete:{ id:'42', displayName:'Test Player' } } });
    if (path.endsWith('/athletes/42/gamelog')) return route.fulfill({ json:data });
    return route.fulfill({ json:{ events:[] } });
  });
  await page.goto(`/#/p/${league}/42`);
  await expect(page.getByText('Test Player', { exact:true })).toBeVisible();
}

test('overlapping hockey streaks have separate lines and extend the log past ten games', async ({ page }) => {
  const points = Array.from({ length:12 }, (_, i) => game(101 + i, 2 + i * 2, i < 2 ? ['1', '0', '1'] : ['0', '1', '1']));
  const dnp = game(200, 3, ['0', '0', '0'], { didNotPlay:true });
  const live = game(201, 1, ['0', '0', '0'], { status:{ type:{ state:'in' } } });
  const breaker = game(202, 27, ['0', '0', '0']);
  const preseason = game(203, 0, ['3', '0', '3']);
  await openPlayer(page, 'nhl', log(['goals', 'assists', 'points'], ['G', 'A', 'PTS'], [...points, dnp, live, breaker], [preseason]));

  const box = page.getByRole('region', { name:'Active streaks' });
  const games = page.locator('.player-game-log');
  const row = id => games.locator('tbody tr').filter({ has:page.locator(`a[href="#/g/nhl/${id}"]`) });
  await expect(box.getByRole('listitem')).toHaveText(['12-game point streak (2 G, 10 A)', 'goals in 2 straight games (2 total)']);
  await expect(games.getByRole('heading')).toHaveText('Last 14 games');
  await expect(row(101).locator('td').nth(1).locator('.streak-track.newest')).toHaveAttribute('title', 'goals in 2 straight games (2 total)');
  await expect(row(101).locator('td').nth(3).locator('.streak-track.newest')).toHaveAttribute('title', '12-game point streak (2 G, 10 A)');
  await expect(row(102).locator('td').nth(1).locator('.streak-track.oldest')).toHaveCount(1);
  await expect(row(112).locator('td').nth(3).locator('.streak-track.oldest')).toHaveCount(1);
  await expect(games.locator('tbody td:first-child .streak-track, tbody td:nth-child(3) .streak-track')).toHaveCount(0);
  await expect(row(200).locator('.streak-track')).toHaveCount(0);
  await expect(row(201).locator('.streak-track')).toHaveCount(0);
  await expect(row(203)).toHaveCount(0);
  const keyColor = await box.locator('.streak-key').first().evaluate(el => getComputedStyle(el).backgroundColor);
  await expect(row(101).locator('td').nth(3).locator('.streak-track')).toHaveCSS('background-color', keyColor);
  await page.setViewportSize({ width:320, height:700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('basketball marks appearances rather than zero-minute games', async ({ page }) => {
  const names = ['minutes', 'points', 'totalRebounds', 'assists'];
  await openPlayer(page, 'wnba', log(names, ['MIN', 'PTS', 'REB', 'AST'], [
    game(301, 1, ['30', '21', '12', '8']), game(302, 2, ['30', '25', '9', '10']),
    game(303, 3, ['0', '0', '0', '0']), game(304, 4, ['30', '28', '11', '3']), game(305, 5, ['30', '5', '3', '2']),
  ]));
  await expect(page.getByRole('region', { name:'Active streaks' }).getByRole('listitem')).toHaveText([
    '20+ points in 3 straight games', 'double-doubles in 3 straight games',
  ]);
  const rows = page.locator('.player-game-log tbody tr');
  const tracks = (row, cell) => rows.nth(row).locator('td').nth(cell).locator('.streak-track');
  await expect(page.locator('.player-game-log .streak-track')).toHaveCount(9);
  await expect(tracks(0, 2)).toHaveCount(2);
  await expect(tracks(0, 3)).toHaveAttribute('title', 'double-doubles in 3 straight games');
  await expect(tracks(0, 4)).toHaveCount(0);
  await expect(tracks(1, 3)).toHaveCount(0);
  await expect(tracks(1, 4)).toHaveAttribute('title', 'double-doubles in 3 straight games');
  await expect(rows.nth(2).locator('.streak-track')).toHaveCount(0);
  await expect(rows.nth(4).locator('.streak-track')).toHaveCount(0);
});

test('goalie streaks mark starts with credited wins and skip relief appearances', async ({ page }) => {
  await openPlayer(page, 'nhl', log(['gameStarted', 'wins'], ['GS', 'W'], [
    game(401, 1, ['0', '1']), game(402, 2, ['1', '1']), game(403, 3, ['1', '1']),
    game(404, 4, ['1', '1']), game(405, 5, ['1', '0']),
  ]));
  await expect(page.getByRole('region', { name:'Active streaks' }).getByRole('listitem')).toHaveText(['won 3 straight starts']);
  await expect(page.locator('.player-game-log tbody tr').nth(0).locator('.streak-track')).toHaveCount(0);
  await expect(page.locator('.player-game-log tbody tr').nth(1).locator('td').nth(2).locator('.streak-track.newest')).toHaveCount(1);
  await expect(page.locator('.player-game-log tbody tr').nth(3).locator('td').nth(2).locator('.streak-track.oldest')).toHaveCount(1);
  await expect(page.locator('.player-game-log .streak-track')).toHaveCount(3);
});

test('an outing with runs allowed and no outs recorded breaks pitching streaks', async ({ page }) => {
  await openPlayer(page, 'mlb', log(['innings', 'runs', 'strikeouts'], ['IP', 'R', 'K'], [
    game(451, 1, ['0.0', '3', '0']), game(452, 2, ['6', '0', '7']),
    game(453, 3, ['6', '0', '7']), game(454, 4, ['6', '0', '7']),
  ]));
  await expect(page.getByRole('region', { name:'Active streaks' })).toContainText('No active streaks');
  await expect(page.locator('.player-game-log .streak-track')).toHaveCount(0);
});

for (const [league, names, stats, tracks] of [
  ['college-football', ['passingAttempts', 'passingYards', 'passingTouchdowns', 'interceptions', 'rushingYards'],
    ['25', '305', '2', '0', '45'], [[2, '300+ passing yards in 3 straight games'], [3, '2+ TD passes in 3 straight games']]],
  ['mlb', ['innings', 'runs', 'strikeouts'], ['6', '0', '7'],
    [[2, '3 straight scoreless outings'], [3, '6+ strikeouts in 3 straight outings']]],
  ['usa.1', ['totalGoals', 'goalAssists'], ['1', '0'], [[1, 'goals in 3 straight appearances']]],
]) {
  test(`${league} marks its own streak stats`, async ({ page }) => {
    const labels = league === 'college-football' ? ['ATT', 'YDS', 'TD', 'INT', 'YDS'] : names;
    await openPlayer(page, league, log(names, labels, [game(501, 1, stats), game(502, 2, stats), game(503, 3, stats)]));
    await expect(page.getByRole('region', { name:'Active streaks' }).getByRole('listitem')).toHaveText(tracks.map(([, text]) => text));
    await expect(page.locator('.player-game-log .streak-track')).toHaveCount(3 * tracks.length);
    for (const [i, title] of tracks) {
      await expect(page.locator('.player-game-log tbody tr').first().locator('td').nth(i).locator('.streak-track')).toHaveAttribute('title', title);
    }
  });
}
