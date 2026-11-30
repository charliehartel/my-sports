const { test, expect } = require('@playwright/test');

const ESPN = /^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//;
const NOW = new Date('2026-11-30T21:00:00Z');
const clubs = Object.fromEntries([
  ['18','SJ','Sharks'], ['4','CHI','Blackhawks'], ['25','DAL','Stars'], ['1','BOS','Bruins'],
  ['22','VAN','Canucks'], ['129764','UTA','Mammoth'], ['124','VGK','Golden Knights'],
  ['6','EDM','Oilers'], ['8','LA','Kings'], ['17','COL','Avalanche'], ['9','MIN','Wild'],
  ['28','WPG','Jets'], ['19','SEA','Kraken'], ['7','FLA','Panthers'], ['10','MTL','Canadiens'],
].map(([id, abbreviation, shortDisplayName]) => [id, { id, abbreviation, shortDisplayName,
  displayName:id === '18' ? 'San Jose Sharks' : shortDisplayName }]));

function game(id, away, home, state, minutes, scores = [0, 0], detail, odds){
  const date = new Date(+NOW + minutes*60e3).toISOString();
  return { id, date, season:{ year:2027, type:2, slug:'regular-season' }, competitions:[{
    date, status:{ type:{ state, completed:state === 'post', name:state === 'post' ? 'STATUS_FINAL' : 'STATUS_SCHEDULED', shortDetail:detail } },
    competitors:[away, home].map((id, i) => ({ team:clubs[id], homeAway:i ? 'home' : 'away',
      score:String(scores[i]), winner:state === 'post' && scores[i] > scores[1-i] })), odds,
  }] };
}
function standings(sharksPoints){
  const division = (name, pairs) => ({ name, standings:{ entries:pairs.map(([id, points]) => ({
    team:clubs[id], stats:Object.entries({ points, wins:Math.floor(points/2), losses:10, gamesPlayed:30,
      otLosses:points%2 }).map(([name, value]) => ({ name, value })),
  })) } });
  return { season:{ year:2027 }, children:[{ name:'Western Conference', children:[
    division('Pacific Division', [['124',49], ['6',48], ['8',44], ['22',38], ['18',sharksPoints], ['19',28]]),
    division('Central Division', [['17',49], ['9',47], ['28',45], ['25',40], ['129764',36], ['4',25]]),
  ] }] };
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time:NOW });
  await page.route(ESPN, route => route.fulfill({ json:{ events:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route(/raw\.githubusercontent\.com\/.*news\.json/, route => route.fulfill({ json:{ items:[
    { team:'sharks', title:'Sharks practice report', source:'espn', sourceName:'ESPN', url:'https://example.org/sharks', published:NOW.toISOString() },
    { team:'bulls', title:'Bulls practice report', source:'espn', sourceName:'ESPN', url:'https://example.org/bulls', published:NOW.toISOString() },
  ], updated:NOW.toISOString(), sources:[] } }));
});

test('local overview shows the schedule, standings, leaders, news, and games that affect the Sharks', async ({ page }) => {
  await page.clock.pauseAt(new Date(+NOW + 1000));
  let boardRequests = 0, sharksPoints = 37, gameState = 'pre', nextDayBoard = false;
  const last = game('501', '18', '6', 'post', -240, [4, 2], 'Final');
  const next = game('502', '4', '18', 'pre', 180);
  const fav = [{ awayTeamOdds:{ favoriteAtOpen:false, underdog:true }, homeTeamOdds:{ favoriteAtOpen:true } }];
  const watch = () => [game('503', '1', '25', gameState, gameState === 'pre' ? 120 : -30, [3, 2],
    gameState === 'post' ? 'Final/OT' : gameState === 'in' ? '3rd' : '', gameState === 'pre' ? fav : undefined),
    game('504', '22', '129764', 'pre', 180), game('505', '7', '10', 'pre', 180)];
  await page.route(/\/nhl\/scoreboard(?:\?|$)/, route => {
    boardRequests++;
    return route.fulfill({ json:{ season:{ year:2027, type:2 }, events:nextDayBoard ? [next] : [next, ...watch()] } });
  });
  await page.route(/\/nhl\/teams\/18\/schedule\?/, route => route.fulfill({ json:{
    team:clubs['18'], season:{ year:2027 }, events:route.request().url().includes('seasontype=2') ? [last, next] : [],
  } }));
  await page.route(/\/nhl\/standings\?/, route => route.fulfill({ json:standings(sharksPoints) }));
  await page.route(/\/nhl\/teams\/18\/athletes\/statistics\?/, route => route.fulfill({ json:{
    requestedSeason:{ year:2027 }, results:[{ name:'team', leaders:[{ athlete:{ displayName:'Macklin Celebrini' },
      statistics:[{ stats:[{ name:'points', value:34, displayValue:'34' }] }],
    }] }],
  } }));
  await page.goto('/?view=bayarea#/t/nhl/18');
  await expect(page.getByRole('tab', { name:'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.team-hero')).toContainText('San Jose Sharks');
  await expect(page.getByRole('heading', { name:'Next games' })).toBeVisible();
  await expect(page.locator('.srow[href="#/g/nhl/502"]')).toContainText('Chicago vs Bay Area');
  await expect(page.locator('.srow[href="#/g/nhl/501"]')).toContainText('4–2');
  await expect(page.getByText('Western Wild Card', { exact:true })).toBeVisible();
  await expect(page.getByText('1 point back of the wild-card spot cutoff')).toBeVisible();
  await expect(page.getByText('Macklin Celebrini · 34')).toBeVisible();
  await expect(page.getByText('Sharks practice report')).toBeVisible();
  await expect(page.getByText('Bulls practice report')).toHaveCount(0);
  await expect(page.getByText('Cheer for Bruins · root against Stars')).toBeVisible();
  await expect(page.getByText('Both teams are in the race')).toBeVisible();
  await expect(page.locator('.race-card')).toHaveCount(2);
  expect(boardRequests).toBe(1);
  await page.setViewportSize({ width:390, height:844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.locator('#bias').click();
  await expect(page.getByRole('heading', { name:'Games to watch' })).toHaveCount(0);
  await expect(page.getByText('Chicago vs Bay Area')).toBeVisible();
  await page.locator('#bias').click();
  await expect(page.getByText('Cheer for Bruins · root against Stars')).toBeVisible();
  expect(boardRequests).toBe(1);

  gameState = 'in';
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('.race-card').filter({ hasText:'Bruins at Stars' })).toContainText('3rd');
  await expect(page.getByText('Cheer for Bruins · root against Stars')).toBeVisible();
  sharksPoints = 39;
  gameState = 'post';
  await page.clock.runFor(1000);
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.getByText('Helpful upset · rival still earns an overtime point')).toBeVisible();
  await expect(page.getByText('Up from 3rd to 2nd · Wild-card spot')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await readSportsCache('finals', 'nhl:503'))?.result.home.score)).toBe('2');
  nextDayBoard = true;
  await page.reload();
  await expect(page.getByText('Up from 3rd to 2nd · Wild-card spot')).toBeVisible();
  await expect(page.getByText('Helpful upset · rival still earns an overtime point')).toBeVisible();

  await page.getByRole('tab', { name:'Schedule' }).click();
  await expect(page).toHaveURL(/\/t\/nhl\/18\/schedule$/);
  await expect(page.getByRole('tab', { name:'Schedule' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.srow[href="#/g/nhl/502"] .region-matchup')).toHaveText('Chicago vs Bay Area');
});

test('cross-region matchups are labeled on Home and the game page', async ({ page }) => {
  const matchup = game('510', '4', '18', 'pre', 180);
  await page.route(/\/nhl\/scoreboard(?:\?|$)/, route => route.fulfill({ json:{ events:[matchup] } }));
  await page.route(/\/nhl\/teams\/sj\/schedule\?/, route => route.fulfill({ json:{ team:clubs['18'], events:[matchup] } }));
  await page.route(/\/nhl\/summary\?event=510/, route => route.fulfill({ json:{
    header:{ season:matchup.season, competitions:matchup.competitions },
  } }));
  await page.goto('/?view=bayarea#/');
  const card = page.locator('.card[href="#/g/nhl/510"]');
  await expect(card.locator('.region-matchup')).toHaveText('Chicago vs Bay Area');
  await card.click();
  await expect(page.locator('.score-hero .region-matchup')).toHaveText('Chicago vs Bay Area');
  expect(await page.evaluate(() => regionMatchup('mlb', 4, 16))).toBe('');
  expect(await page.evaluate(() => regionMatchup('nhl', 1, 18))).toBe('');
});

test('enabling Local bias starts refreshing a live rival while the local team is idle', async ({ page }) => {
  const pausedAt = new Date(+NOW + 1000);
  await page.clock.pauseAt(pausedAt);
  await page.addInitScript(() => localStorage.setItem('localBias:bayarea', 'false'));
  let calls = 0;
  await page.route(/\/nhl\/scoreboard$/, route => route.fulfill({ json:{ events:[
    game('601', '1', '25', 'in', -20, [++calls, 2], '2nd 12:00'),
  ] } }));
  await page.route(/\/nhl\/standings\?/, route => route.fulfill({ json:standings(37) }));
  await page.route(/\/nhl\/teams\/18\/schedule\?/, route => route.fulfill({ json:{ team:clubs['18'], season:{ year:2027 }, events:[] } }));
  await page.goto('/?view=bayarea#/t/nhl/18');
  await expect(page.locator('#updated')).toContainText('Updated');
  await expect(page.locator('.race-card')).toHaveCount(0);
  await page.clock.runFor(40e3);
  expect(calls).toBe(1);

  await page.locator('#bias').click();
  const rival = page.locator('.race-card').filter({ hasText:'Bruins at Stars' });
  await expect(rival).toContainText('2–2');
  await expect.poll(() => page.evaluate(() => tview.overview.loading)).toBe(false);
  await page.clock.runFor(30e3);
  await expect(rival).toContainText('3–2');
});

test('race tables use records for baseball and basketball and league points for soccer', async ({ page }) => {
  await page.goto('/#/');
  const result = await page.evaluate(() => {
    const group = (name, rows) => ({ name, standings:{ entries:rows.map(([id, wins, losses, points]) => ({
      team:{ id }, stats:Object.entries({ wins, losses, points }).map(([name, value]) => ({ name, value })),
    })) } });
    const west = group('West', [['a',50,30,-10], ['b',49,31,100], ['c',48,32,0]]);
    const east = group('East', [['d',55,25,0], ['e',51,29,0]]);
    const mlb = raceTables('mlb', { children:[{ name:'National League', children:[west, east] }] }, 'b');
    const nba = raceTables('nba', { children:[{ name:'Western Conference', children:[west, east] }] }, 'b');
    const nwsl = raceTables('usa.nwsl', { children:[group('NWSL Regular Season', [['b',10,6,39], ['a',11,10,35]])] }, 'b');
    const north = group('NFC North', [['a',8,4,0], ['b',8,4,0]]);
    north.standings.entries.forEach((r, i) => r.stats.push({ name:'playoffSeed', value:i ? 2 : 5 }));
    const nfl = raceTables('nfl', { children:[{ name:'NFC', children:[north] }] }, 'b');
    return { division:mlb[0].rows.map(r => r.id), wild:mlb[1].rows.map(r => r.id),
      nba:nba[1].rows.map(r => r.id), nwsl:nwsl[0].rows.map(r => r.id), nwslCut:nwsl[0].cuts[0][0],
      nfl:nfl[0].rows.map(r => r.id) };
  });
  expect(result).toEqual({ division:['a','b','c'], wild:['e','b','c'], nba:['d','e','a','b','c'],
    nwsl:['b','a'], nwslCut:8, nfl:['b','a'] });
});
