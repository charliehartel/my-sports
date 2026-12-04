const { test, expect } = require('@playwright/test');

const TEAM = { id:'5', abbreviation:'CLE', displayName:'Cleveland' };
const stat = (name, abbreviation, value, displayValue = String(value), rankDisplayValue) => ({ name, abbreviation, value, displayValue, rankDisplayValue });
const row = (id, values) => ({ athlete:{ id }, statistics:[{ stats:Object.entries(values).map(([name, value]) => stat(name, name, value)) }] });
const season = (year, results) => ({ requestedSeason:{ year, type:2 }, team:TEAM, results });
const api = /^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//;

async function mockPage(page, stats, options = {}){
  const { team = TEAM, title = '2026-27 regular season stats', year = 2027, type = 2 } = options;
  await page.route(api, route => {
    const path = new URL(route.request().url()).pathname;
    const playerId = path.match(/\/athletes\/(42|43)$/)?.[1];
    if (playerId) return route.fulfill({ json:{ season:{ year, type:{ type } }, athlete:{
      id:playerId, displayName:`Player ${playerId}`, team, statsSummary:{ displayName:title, statistics:stats },
    } } });
    return route.fulfill({ json:{ events:[] } });
  });
}
const tile = (page, label) => page.locator('.tile').filter({ has:page.locator('.tl').getByText(label, { exact:true }) });
const ranks = (page, label) => tile(page, label).locator('.player-stat-ranks > div');

test('NBA cards keep the league rank and reuse the same team snapshot across players', async ({ page }) => {
  const stats = [stat('avgPoints', 'PTS', 21.5, '21.5', '8th'), stat('avgRebounds', 'REB', 7.2, '7.2', 'Tied-34th'),
    stat('avgAssists', 'AST', 7, '7.0', '21st')];
  await mockPage(page, stats);
  let requests = 0;
  await page.route('**/teams/5/athletes/statistics?seasontype=2&season=2027', route => {
    requests++;
    return route.fulfill({ json:season(2027, [{ name:'game', leaders:[
      row('42', { avgPoints:21.5, avgRebounds:7.2, avgAssists:3 }), row('43', { avgPoints:21.5, avgRebounds:7.2 }),
      row('44', { avgPoints:24, avgRebounds:2 }), row('45', { avgPoints:19, avgRebounds:4 }),
    ] }]) });
  });
  await page.goto('/#/p/nba/42');
  await expect(ranks(page, 'PTS')).toHaveText([/NBA\s*8th/, /CLE\s*T-2nd/]);
  await expect(ranks(page, 'REB')).toHaveText([/NBA\s*T-34th/, /CLE\s*T-1st/]);
  await expect(ranks(page, 'AST')).toHaveText([/NBA\s*21st/, /CLE\s*—/]);

  await page.evaluate(() => { location.hash = '#/p/nba/43'; });
  await expect(page.locator('.player-hero')).toContainText('Player 43');
  await expect(ranks(page, 'PTS')).toHaveText([/NBA\s*8th/, /CLE\s*T-2nd/]);
  expect(requests).toBe(1);
  await page.setViewportSize({ width:320, height:700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('baseball ranks pitcher records by wins and ERA among qualified pitchers', async ({ page }) => {
  await mockPage(page, [stat('wins-losses', 'W-L', 7, '7-5', 'Tied-28th'), stat('ERA', 'ERA', 2.36, '2.36', '9th')],
    { title:'2026 season stats', year:2026, type:4 });
  await page.route('**/teams/5/athletes/statistics?seasontype=2&season=2026', route => route.fulfill({ json:season(2026, [
    { name:'pitching', leaders:[row('42', { wins:7, ERA:2.36, isQualified:1 }), row('43', { wins:8, ERA:2.89, isQualified:1 }),
      row('44', { wins:1, ERA:0.21, isQualified:0 })] },
  ]) }));
  await page.goto('/#/p/mlb/42');
  await expect(ranks(page, 'W-L')).toHaveText([/MLB\s*T-28th/, /CLE\s*2nd/]);
  await expect(ranks(page, 'ERA')).toHaveText([/MLB\s*9th/, /CLE\s*1st/]);
});

test('soccer uses one competition leaderboard for both club and league ranks', async ({ page }) => {
  await mockPage(page, [stat('totalGoals', 'G', 8), stat('starts-subIns', 'START', 15, '15 (2)')],
    { team:{ id:'191', abbreviation:'SJ', displayName:'San Jose Earthquakes' }, title:'2026 MLS Stats', year:2026 });
  const leader = (id, team, value) => ({ athlete:{ $ref:`https://example.com/athletes/${id}?lang=en` }, team:{ $ref:`https://example.com/teams/${team}` }, value });
  await page.route('**/soccer/leagues/usa.1/seasons/2026/types/1/leaders?limit=250', route => route.fulfill({ json:{ categories:[
    { name:'goals', leaders:[leader(45, 100, 12), leader(43, 191, 10), leader(42, 191, 8), leader(44, 193, 8)] },
  ] } }));
  await page.goto('/#/p/usa.1/42');
  await expect(ranks(page, 'G')).toHaveText([/MLS\s*T-3rd/, /SJ\s*2nd/]);
  await expect(ranks(page, 'START')).toHaveText([/MLS\s*—/, /SJ\s*—/]);
});

test('WNBA leaderboard ranks fill in for matching totals only', async ({ page }) => {
  await mockPage(page, [stat('avgAssists', 'AST', 8.325, '8.3'), stat('avgPoints', 'PTS', 22.275, '22.3')],
    { title:'2026 regular season stats', year:2026, type:4 });
  await page.route('**/teams/5/athletes/statistics?seasontype=2&season=2026', route => route.fulfill({ json:season(2026, [
    { name:'game', leaders:[row('43', { avgAssists:9.2, avgPoints:23 }), row('42', { avgAssists:8.325, avgPoints:22.275 })] },
  ]) }));
  const leader = (id, value) => ({ athlete:{ id }, value });
  await page.route('**/basketball/leagues/wnba/seasons/2026/types/2/leaders?limit=250', route => route.fulfill({ json:{ categories:[
    { name:'assistsPerGame', leaders:[leader('43', 9.2), leader('42', 8.324999809265137)] },
    { name:'pointsPerGame', leaders:[leader('43', 23), leader('42', 20.8)] },
  ] } }));
  await page.goto('/#/p/wnba/42');
  await expect(ranks(page, 'AST')).toHaveText([/WNBA\s*2nd/, /CLE\s*2nd/]);
  await expect(ranks(page, 'PTS')).toHaveText([/WNBA\s*—/, /CLE\s*2nd/]);
});
