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
  await expect(page.locator('.overview-ranks').getByText('Western Wild Card', { exact:true })).toBeVisible();
  await expect(page.getByText('1 point back of the wild-card spot cutoff')).toBeVisible();
  const points = page.locator('.overview-leader').filter({ hasText:'Points' });
  await expect(points.locator('.num')).toHaveText('34');
  await expect(points.locator('.who')).toHaveText('Macklin Celebrini');
  await expect(page.locator('.newslist').getByText('Sharks practice report')).toBeVisible();
  await expect(page.locator('.team-brief').getByText('Sharks practice report')).toBeVisible(); // the newest story is in "Right now" too
  await expect(page.getByText('Bulls practice report')).toHaveCount(0);
  await expect(page.getByRole('heading', { name:'Root for the Bruins' })).toBeVisible();
  await expect(page.getByRole('heading', { name:'No clear rooting pick' })).toBeVisible();
  const twoRivals = page.locator('.race-card').filter({ has:page.getByRole('heading', { name:'No clear rooting pick' }) });
  await expect(twoRivals.getByRole('table')).toHaveCount(1);
  await expect(twoRivals.locator('.race-rival [scope="row"]')).toHaveText(['Canucks Rival', 'Mammoth Rival']);
  await expect(page.locator('.race-card')).toHaveCount(2);
  expect(boardRequests).toBe(1);
  await page.setViewportSize({ width:390, height:844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.getByLabel('Settings', { exact:true }).click();
  await page.locator('#bias').click();
  await expect(page.getByRole('heading', { name:'Games to watch' })).toHaveCount(0);
  await expect(page.getByText('Chicago vs Bay Area')).toBeVisible();
  await page.locator('#bias').click();
  await expect(page.getByRole('heading', { name:'Root for the Bruins' })).toBeVisible();
  expect(boardRequests).toBe(1);

  gameState = 'in';
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('.race-card').filter({ hasText:'Bruins at Stars' })).toContainText('3rd');
  await expect(page.getByRole('heading', { name:'Root for the Bruins' })).toBeVisible();
  sharksPoints = 39;
  gameState = 'post';
  await page.clock.runFor(1000);
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.getByText('Helpful upset · rival still earns an overtime point')).toBeVisible();
  await expect(page.getByText('Pregame odds favored Stars.')).toBeVisible();
  const savedTable = page.getByRole('table', { name:'Western Wild Card At time of pick' });
  await expect(savedTable.locator('.race-local td:last-child')).toHaveText('37');
  await expect(page.getByText('Up from 3rd to 2nd · Wild-card spot')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await readSportsCache('finals', 'nhl:503'))?.result.home.score)).toBe('2');
  nextDayBoard = true;
  await page.reload();
  await expect(page.getByText('Up from 3rd to 2nd · Wild-card spot')).toBeVisible();
  await expect(page.getByText('Helpful upset · rival still earns an overtime point')).toBeVisible();
  await expect(savedTable.locator('.race-local td:last-child')).toHaveText('37');

  await page.getByRole('tab', { name:'Schedule' }).click();
  await expect(page).toHaveURL(/\/t\/nhl\/18\/schedule$/);
  await expect(page.getByRole('tab', { name:'Schedule' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.srow[href="#/g/nhl/502"] .region-matchup')).toHaveText('Chicago vs Bay Area');
});

test('a watch card leads with the pick and highlights the local team and a non-adjacent rival', async ({ page }) => {
  const matchup = game('515', '4', '28', 'pre', 180);
  const data = standings(37);
  const chicago = data.children[0].children[1].standings.entries.find(e => e.team.id === '4');
  chicago.stats.find(s => s.name === 'points').value = 35;
  await page.route(/\/nhl\/scoreboard$/, route => route.fulfill({ json:{ events:[matchup] } }));
  await page.route(/\/nhl\/standings\?/, route => route.fulfill({ json:data }));
  await page.route(/\/nhl\/teams\/18\/schedule\?/, route => route.fulfill({ json:{ team:clubs['18'], season:{ year:2027 }, events:[] } }));
  await page.route(/\/nhl\/summary\?event=515$/, route => route.fulfill({
    json:{ header:{ season:matchup.season, competitions:matchup.competitions } },
  }));
  await page.goto('/?view=bayarea#/t/nhl/18');
  const card = page.locator('.race-card');
  await expect(card.locator(':scope > h3:first-child')).toHaveText('Root for the Jets');
  const table = card.getByRole('table', { name:'Western Wild Card' });
  await expect(table.getByRole('columnheader')).toHaveText(['Rank', 'Team', 'PTS']);
  await expect(table.locator('tbody th')).toHaveText(['Sharks Your team', 'Mammoth', 'Blackhawks Rival']);
  await expect(table.locator('.race-local td')).toHaveText(['3', '37']);
  await expect(table.locator('.race-rival td')).toHaveText(['5', '35']);
  await expect(card.getByText(/regulation win/i)).toHaveCount(0);
  const link = card.getByRole('link', { name:'Blackhawks at Jets' });
  await expect(link).toHaveAttribute('href', '#/g/nhl/515');
  await link.click();
  await expect(page.locator('.fan-rooting').getByRole('heading', { name:'Root for the Jets' })).toBeVisible();
});

test('games to watch drops yesterday’s finals from a crowded list and ranks today’s games by stakes', async ({ page }) => {
  const live = game('540', '7', '129764', 'in', -20, [2, 1], '2nd');
  const stars = game('541', '1', '25', 'pre', 30);
  const blackhawks = game('542', '4', '10', 'pre', 50);
  const canucks = game('543', '22', '6', 'pre', 180);
  const yesterday = game('544', '1', '22', 'post', -20*60, [3, 1], 'Final');
  const anotherFinal = game('545', '1', '4', 'post', -21*60, [3, 2], 'Final');
  let events = [yesterday, stars, live];
  const data = standings(37);
  data.children[0].children[1].standings.entries.find(e => e.team.id === '4')
    .stats.find(s => s.name === 'points').value = 35;
  await page.route(/\/nhl\/scoreboard$/, route => route.fulfill({ json:{ events } }));
  await page.route(/\/nhl\/standings\?/, route => route.fulfill({ json:data }));
  await page.route(/\/nhl\/teams\/18\/schedule\?/, route => route.fulfill({ json:{ team:clubs['18'], season:{ year:2027 }, events:[] } }));
  await page.goto('/?view=bayarea#/t/nhl/18');
  const links = page.locator('.race-card .race-matchup');
  await expect(links).toHaveText(['Panthers at Mammoth', 'Bruins at Stars', 'Bruins at Canucks']);

  events = [...events, anotherFinal];
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(links).toHaveText(['Panthers at Mammoth', 'Bruins at Stars']);

  // The closer wild-card matchup ranks ahead of an earlier start, and the fourth pick is hidden.
  events = [blackhawks, stars, live, canucks, yesterday, anotherFinal];
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(links).toHaveText(['Panthers at Mammoth', 'Canucks at Oilers', 'Bruins at Stars']);
});

test('cross-region matchups keep their label on the game page and omit it on Home', async ({ page }) => {
  const matchup = game('510', '4', '18', 'pre', 180);
  await page.route(/\/nhl\/scoreboard(?:\?|$)/, route => route.fulfill({ json:{ events:[matchup] } }));
  await page.route(/\/nhl\/teams\/sj\/schedule\?/, route => route.fulfill({ json:{ team:clubs['18'], events:[matchup] } }));
  await page.route(/\/nhl\/summary\?event=510/, route => route.fulfill({ json:{
    header:{ season:matchup.season, competitions:matchup.competitions },
  } }));
  await page.goto('/?view=bayarea#/');
  const card = page.locator('.card[href="#/g/nhl/510"]');
  await expect(card).toBeVisible();
  await expect(card.locator('.region-matchup')).toHaveCount(0);
  await card.click();
  await expect(page.locator('.score-hero .region-matchup')).toHaveText('Chicago vs Bay Area');
  expect(await page.evaluate(() => regionMatchup('mlb', 4, 16))).toBe('');
  expect(await page.evaluate(() => regionMatchup('nhl', 1, 18))).toBe('');
});

test('Bay Area TV starts on and its setting carries across pages and reloads', async ({ page }) => {
  const date = '2026-12-06T18:00:00Z';
  const browns = { id:'5', abbreviation:'CLE', shortDisplayName:'Browns', displayName:'Cleveland Browns' };
  const comp = {
    date, status:{ type:{ state:'pre', name:'STATUS_SCHEDULED' } },
    competitors:[{ team:browns, homeAway:'home' }, { team:{ id:'23', abbreviation:'PIT', displayName:'Steelers' }, homeAway:'away' }],
    broadcasts:[{ market:'national', names:['CBS'] }], venue:{ fullName:'Cleveland Stadium' },
  };
  const event = { id:'705', date, season:{ year:2026, type:2 }, competitions:[comp] };
  let regionalRequests = 0, summaries = 0;
  await page.route(/\/nfl\/scoreboard\?dates=20261206$/, route => {
    regionalRequests++;
    return route.fulfill({ json:{ events:[{ id:'706', date, competitions:[{
      broadcasts:comp.broadcasts, competitors:[{ team:{ abbreviation:'SF' } }],
    }] }] } });
  });
  await page.route(/\/nfl\/scoreboard$/, route => route.fulfill({ json:{ events:[event] } }));
  await page.route(/\/nfl\/teams\/(?:5|cle)\/schedule\?/, route => route.fulfill({ json:{
    team:browns, season:{ year:2026 }, events:route.request().url().includes('seasontype=2') ? [event] : [],
  } }));
  await page.route(/\/nfl\/summary\?event=705$/, route => {
    summaries++;
    return route.fulfill({ json:{ header:{ season:event.season, competitions:[comp] }, gameInfo:{ venue:comp.venue } } });
  });

  await page.goto('/#/');
  const settings = page.getByLabel('Settings', { exact:true });
  const tv = page.getByRole('checkbox', { name:'Bay Area TV', exact:true });
  const card = page.locator('.card[href="#/g/nfl/705"]');
  await expect(card.locator('.bay')).toContainText('KPIX 5 has the 49ers');
  await settings.click();
  await expect(tv).toBeChecked();
  await tv.uncheck();
  await expect(card.locator('.bay')).toHaveCount(0);
  await expect(card.locator('.foot')).toHaveText('CBS · Cleveland Stadium');

  await page.goto('/#/t/nfl/5/schedule');
  await expect(page.locator('.srow[href="#/g/nfl/705"]')).toBeVisible();
  await expect(page.locator('.srow[href="#/g/nfl/705"] .sbay')).toHaveCount(0);
  await page.goto('/#/g/nfl/705');
  await page.reload();
  const footer = page.locator('.hero-foot');
  await expect(footer).toContainText('Cleveland Stadium · CBS');
  await expect(footer.locator('.bay, .baynote')).toHaveCount(0);
  expect(regionalRequests).toBe(1);
  const previousLookups = regionalRequests, previousSummaries = summaries;
  await settings.click();
  await expect(tv).not.toBeChecked();
  await tv.check();
  await expect(footer.locator('.bay')).toContainText('KPIX 5 has the 49ers');
  await expect(footer.locator('.baynote')).toBeVisible();
  expect(regionalRequests).toBe(previousLookups + 1);
  expect(summaries).toBe(previousSummaries);
  await page.reload();
  await settings.click();
  await expect(tv).toBeChecked();
});

async function mockFanMatchup(page){
  const id = '550';
  let finished = false, nhlStandingsCalls = 0;
  const matchup = () => game(id, '4', '28', finished ? 'post' : 'pre', finished ? -45 : 180, [1, 3], finished ? 'Final' : '');
  await page.route(/\/nhl\/scoreboard$/, route => route.fulfill({ json:{ events:[matchup()] } }));
  await page.route(/\/nhl\/standings\?/, route => {
    nhlStandingsCalls++;
    const data = standings(37);
    const chicago = data.children[0].children[1].standings.entries.find(e => e.team.id === '4');
    chicago.stats.find(s => s.name === 'points').value = finished ? 25 : 35;
    return route.fulfill({ json:data });
  });
  await page.route(/\/nhl\/summary\?event=550$/, route => {
    const e = matchup();
    return route.fulfill({ json:{ header:{ season:e.season, competitions:e.competitions } } });
  });
  return { id, finish:() => { finished = true; }, standingsCalls:() => nhlStandingsCalls };
}

test('a saved fan region adds the same rooting pick to another region’s home and game page', async ({ page }) => {
  const { id, finish, standingsCalls } = await mockFanMatchup(page);
  await page.goto('/?view=bayarea#/');
  const fan = page.getByLabel('Fan region', { exact:true });
  await page.getByLabel('Settings', { exact:true }).click();
  await fan.selectOption('bayarea');
  await page.getByLabel('Region', { exact:true }).selectOption('chicago');
  await expect(page).toHaveURL(/view=chicago/);
  const card = page.locator(`.card[href="#/g/nhl/${id}"]`);
  await expect(card.locator('.fan-pick')).toHaveText('Root for the Jets · Sharks race');
  const callsOnHome = standingsCalls();
  await card.locator('.fan-pick').click();
  const guidance = page.locator('.fan-rooting');
  await expect(guidance.getByRole('heading', { name:'Root for the Jets' })).toBeVisible();
  await expect(guidance).toContainText('A loss by the Blackhawks helps the Sharks in the standings.');
  await expect(guidance.locator('.race-local th')).toHaveText('Sharks Your team');
  await expect(guidance.locator('.race-rival th')).toHaveText('Blackhawks Rival');
  expect(standingsCalls()).toBe(callsOnHome);
  const insight = await page.evaluate(() => ({
    preferred: insightsBox(gameCtx(view), [
      { who:'1', score:1, teamId:'28', positive:true, text:'Jets doing well' },
      { who:'2', score:2, teamId:'4', positive:true, text:'Blackhawks doing well' },
    ]),
    favorite: isMine('nhl', '28'),
  }));
  expect(insight.preferred).toContain('Jets doing well');
  expect(insight.preferred).not.toContain('Blackhawks doing well');
  expect(insight.favorite).toBe(false);

  await page.setViewportSize({ width:320, height:844 });
  await page.getByLabel('Settings', { exact:true }).click();
  await expect(page.getByRole('checkbox', { name:'Local bias for Bay Area teams' })).toBeChecked();
  await expect(fan).toHaveValue('bayarea');
  const layout = await page.evaluate(() => ({
    width:document.documentElement.scrollWidth,
    header:document.querySelector('header.top').scrollWidth,
    app:document.getElementById('app').scrollWidth,
  }));
  expect(layout).toEqual({ width:320, header:320, app:320 });
  await fan.press('Escape');
  finish();
  await page.reload();
  await expect(guidance.getByRole('heading', { name:'Helpful final' })).toBeVisible();
  await expect(guidance.getByRole('table', { name:'Western Wild Card At time of pick' })).toBeVisible();
  await expect(page.locator('.winbanner')).toHaveCount(0);

  await page.getByLabel('Settings', { exact:true }).click();
  await page.getByRole('checkbox', { name:'Local bias for Bay Area teams' }).uncheck();
  await expect(guidance).toHaveCount(0);
  await page.getByLabel('Region', { exact:true }).selectOption('bayarea');
  await expect(page).toHaveURL(/view=bayarea/);
  await page.getByLabel('Settings', { exact:true }).click();
  await expect(page.getByRole('checkbox', { name:'Local bias for Bay Area teams' })).not.toBeChecked();
});

test('a rooting pick shown only on Home survives a final that moves the rival out of range', async ({ page }) => {
  const { id, finish } = await mockFanMatchup(page);
  await page.addInitScript(() => localStorage.setItem('fanRegion', JSON.stringify('bayarea')));
  await page.goto('/?view=chicago#/');
  const card = page.locator(`.card[href="#/g/nhl/${id}"]`);
  await expect(card.locator('.fan-pick')).toHaveText('Root for the Jets · Sharks race');
  await page.evaluate(gameId => {
    const key = 'teamRace:nhl:18', data = JSON.parse(localStorage.getItem(key)), rows = data.picks[gameId].tables[0].rows;
    rows.unshift({ rank:2, name:'Canucks', value:38 });
    rows.push({ rank:6, name:'Kraken', value:28 });
    localStorage.setItem(key, JSON.stringify(data));
  }, id);
  finish();
  await page.reload();
  await expect(card.locator('.fan-pick')).toHaveText('Helpful final · Sharks race');
  await card.locator('.fan-pick').click();
  const guidance = page.locator('.fan-rooting');
  const saved = guidance.getByRole('table', { name:'Western Wild Card At time of pick' });
  await expect(saved.locator('tbody th')).toHaveText(['Sharks Your team', 'Mammoth', 'Blackhawks Rival']);
  await expect(saved.locator('.race-rival td:last-child')).toHaveText('35');
});

test('a non-odds upset keeps its pregame evidence without using postgame standings to guess', async ({ page }) => {
  await page.clock.pauseAt(new Date(+NOW + 1000));
  let final = false, calls = 0;
  const boardGames = () => {
    const seen = game('630', '1', '25', final ? 'post' : 'pre', 1, [4, 2], final ? 'Final' : '');
    if (!final) return [seen];
    return [seen, game('631', '1', '25', 'post', 2, [4, 2], 'Final')];
  };
  await page.route(/\/nhl\/scoreboard$/, route => {
    calls++;
    return route.fulfill({ json:{ events:boardGames() } });
  });
  await page.route(/\/nhl\/standings\?/, route => {
    const data = standings(37);
    data.children.push({ name:'Eastern Conference', standings:{ entries:[{ team:clubs['1'], stats:[
      { name:'points', value:16 }, { name:'gamesPlayed', value:30 }, { name:'wins', value:8 },
    ] }] } });
    return route.fulfill({ json:data });
  });
  await page.route(/\/nhl\/teams\/18\/schedule\?/, route => route.fulfill({ json:{ team:clubs['18'], season:{ year:2027 }, events:[] } }));
  await page.goto('/?view=bayarea#/t/nhl/18');
  await expect(page.getByRole('heading', { name:'Root for the Bruins' })).toBeVisible();
  expect(calls).toBe(1);
  const standingsBasis = 'Pregame points per game · Stars 1.33, Bruins 0.53.';
  final = true;
  await page.clock.setSystemTime(new Date(+NOW + 180e3));
  await page.getByRole('button', { name:'Refresh now' }).click();
  const tracked = page.locator('.race-card').filter({ has:page.locator('a[href="#/g/nhl/630"]') });
  const unseen = page.locator('.race-card').filter({ has:page.locator('a[href="#/g/nhl/631"]') });
  await expect(tracked).toContainText('Helpful upset');
  await expect(tracked).toContainText(standingsBasis);
  await expect(unseen).toContainText('Helpful final');
  expect(calls).toBe(2);
  await page.reload();
  await expect(tracked).toContainText(standingsBasis);
  await expect(unseen).toContainText('Helpful final');
});

test('upset evidence uses records, college rankings, streaks, and only prior confirmed matchups', async ({ page }) => {
  await page.goto('/#/');
  const result = await page.evaluate(() => {
    const winner = { id:'1', name:'Bruins' }, rival = { id:'25', name:'Stars' };
    const record = summary => ({ records:[{ type:'total', summary }] });
    const ranked = current => ({ curatedRank:{ current } });
    const stats = (a, b) => new Map([[winner.id, { st:a }], [rival.id, { st:b }]]);
    const streaks = stats({ streak:{ displayValue:'L3' } }, { streak:{ displayValue:'W4' } });
    const form = stats({ 'Last Ten Games':{ summary:'2-8' } }, { 'Last Ten Games':{ summary:'8-2' } });
    const shortForm = stats({ 'Last Ten Games':{ summary:'0-7' } }, { 'Last Ten Games':{ summary:'8-0' } });
    const g = { id:'640', league:'nhl', date:new Date() }, now = +g.date;
    const event = (id, time, rivalWon = true, completed = true) => ({
      id, date:new Date(now + time).toISOString(),
      statusType:{ state:completed ? 'post' : 'in', completed },
      competitors:[{ team:winner, homeAway:'away', score:rivalWon ? '2' : '4', winner:!rivalWon },
        { team:rival, homeAway:'home', score:rivalWon ? '4' : '2', winner:rivalWon }],
    });
    const series = entries => rememberMatchupSeries('nhl', g.id, [{ type:'season', events:entries }]);
    const hist = () => matchupUpsetReason(g, winner.id, rival.id, rival.name);
    const older = [event('a', -48*H), event('b', -120*H)];
    series([...older, event('a', -48*H), event(g.id, -H), event('future', H), event('live', -H, true, false)]);
    const insufficient = hist();
    series([...older, event('c', -240*H)]);
    const history = hist();
    series([...older, event('c', -240*H), event('d', -H, false)]);
    return {
      ranked:pregameUpsetReason('college-football', winner, rival, ranked(99), ranked(8)),
      weakRanking:pregameUpsetReason('college-football', winner, rival, ranked(24), ranked(21)),
      records:pregameUpsetReason('nba', winner, rival, record('5-14'), record('17-4')),
      smallSample:pregameUpsetReason('nba', winner, rival, record('0-3'), record('3-0')),
      streaks:pregameUpsetReason('nfl', winner, rival, null, null, streaks),
      form:pregameUpsetReason('mlb', winner, rival, null, null, form),
      shortForm:pregameUpsetReason('mlb', winner, rival, null, null, shortForm),
      insufficient, history, endedStreak:hist(),
    };
  });
  expect(result).toEqual({
    ranked:'Unranked Bruins faced No. 8 Stars.',
    weakRanking:'',
    records:'Pregame records · Stars 17–4, Bruins 5–14.',
    smallSample:'',
    streaks:'Stars had won 4 straight. Bruins had lost 3 straight.',
    form:'Stars had won 8 of its last 10. Bruins had lost 8 of its last 10.',
    shortForm:'',
    insufficient:'',
    history:'Stars won the three most recent meetings in the available results.',
    endedStreak:'',
  });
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

  await page.getByLabel('Settings', { exact:true }).click();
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

test('overview leader tiles show league ranks, and the injury report groups who is out', async ({ page }) => {
  await page.clock.pauseAt(new Date(+NOW + 1000));
  const core = 'https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl';
  await page.route(/\/nhl\/teams\/18\/athletes\/statistics\?/, route => route.fulfill({ json:{
    requestedSeason:{ year:2027 }, results:[{ name:'team', leaders:[
      { athlete:{ id:'101', displayName:'Macklin Celebrini' }, statistics:[{ stats:[
        { name:'points', value:35, displayValue:'35' }, { name:'goals', value:12, displayValue:'12' }, { name:'assists', value:23, displayValue:'23' }] }] },
    ] }],
  } }));
  let rankCalls = 0;
  await page.route(/sports\.core\.api\.espn\.com\/v2\/sports\/hockey\/leagues\/nhl\/seasons\/2027\/types\/2\/athletes\/101\/statistics/, route => {
    rankCalls++;
    return route.fulfill({ json:{ splits:{ categories:[{ name:'offensive', stats:[
      { name:'points', rankDisplayValue:'3rd' }, { name:'goals', rankDisplayValue:'Tied-14th' }, { name:'assists', rankDisplayValue:'2nd' }] }] } } });
  });
  await page.route(/\/nhl\/teams\/18\/injuries$/, route => route.fulfill({ json:{ count:3, items:[
    { $ref:`${core}/teams/18/injuries/1` }, { $ref:`${core}/teams/18/injuries/2` }, { $ref:`${core}/teams/18/injuries/3` }, { $ref:`${core}/teams/18/injuries/4` }] } }));
  const injury = (aid, status, type, returnDate, shortComment) => ({ status, athlete:{ $ref:`${core}/athletes/${aid}` },
    details:{ type, returnDate }, shortComment, date:NOW.toISOString() });
  await page.route(/\/nhl\/teams\/18\/injuries\/1$/, route => route.fulfill({ json:{ ...injury('201', 'Injured Reserve', 'Upper Body', '2026-12-08'), details:{ type:'Upper Body', detail:'Not Specified', returnDate:'2026-12-08' } } }));
  await page.route(/\/nhl\/teams\/18\/injuries\/2$/, route => route.fulfill({ json:injury('202', 'Day-To-Day', 'Lower Body', '2026-12-01', 'Trouba will be a game-time decision Tuesday.') }));
  await page.route(/\/nhl\/teams\/18\/injuries\/3$/, route => route.fulfill({ json:injury('203', 'Out', 'Suspension', '') }));
  // cleared to play: ESPN keeps them in the feed as "Active", the report leaves them off (and skips their lookup)
  await page.route(/\/nhl\/teams\/18\/injuries\/4$/, route => route.fulfill({ json:injury('299', 'Active', 'Knee', '', 'Cleared for full practice.') }));
  await page.route(/\/nhl\/teams\/18\/roster$/, route => route.fulfill({ json:{ athletes:[{ position:'Forwards', items:[
    { id:'201', displayName:'Igor Chernyshov', position:{ abbreviation:'LW' } }, { id:'203', displayName:'Brenden Dillon', position:{ abbreviation:'D' } }] },
    { position:'Defense', items:[{ id:'202', displayName:'Jacob Trouba', position:{ abbreviation:'D' } }] }] } }));
  await page.goto('/?view=bayarea#/t/nhl/18');
  const tile = label => page.locator('.overview-leader').filter({ hasText:label });
  await expect(tile('Points').locator('.lrk')).toHaveText('3rd in NHL');
  await expect(tile('Goals').locator('.lrk')).toHaveText('T-14th in NHL');
  await expect(tile('Assists').locator('.lrk')).toHaveText('2nd in NHL');
  expect(rankCalls).toBe(1); // one player leads all three: one request
  const report = page.locator('.injury-report');
  await expect(page.getByRole('heading', { name:/Injury report/ })).toContainText('3');
  await expect(report.locator('.outgrp')).toHaveText(['Injured reserve', 'Out', 'Day-to-day']);
  await expect(report.locator('.outblock.ir')).toContainText('Igor Chernyshov');
  await expect(report.locator('.outblock.ir')).toContainText('Upper Body · expected back Dec 8');
  await expect(report.locator('.outblock.dtd')).toContainText('Trouba will be a game-time decision Tuesday.');
  await expect(report.locator('.outblock.out')).toContainText('Brenden Dillon');
  await expect(report).not.toContainText('Cleared for full practice');
  await expect(report.locator('.outgrp')).not.toContainText(['Other']);
});

test('a failed roster or injury detail keeps the last full injury report', async ({ page }) => {
  await page.clock.pauseAt(new Date(+NOW + 1000));
  const core = 'https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl';
  let failRoster = false, failDetail = false;
  await page.route(/\/nhl\/teams\/18\/injuries$/, route => route.fulfill({ json:{ items:[{ $ref:`${core}/teams/18/injuries/1` }, { $ref:`${core}/teams/18/injuries/2` }] } }));
  await page.route(/\/nhl\/teams\/18\/injuries\/1$/, route => route.fulfill({ json:{ status:'Out', athlete:{ $ref:`${core}/athletes/201` }, details:{ type:'Knee' } } }));
  await page.route(/\/nhl\/teams\/18\/injuries\/2$/, route => failDetail ? route.fulfill({ status:500, body:'' })
    : route.fulfill({ json:{ status:'Day-To-Day', athlete:{ $ref:`${core}/athletes/299` }, details:{ type:'Illness' } } }));
  // 299 isn't on the roster: their athlete record supplies the name
  await page.route(/\/athletes\/299$/, route => route.fulfill({ json:{ id:'299', displayName:'Long Term', position:{ abbreviation:'C' } } }));
  await page.route(/\/nhl\/teams\/18\/roster$/, route => failRoster ? route.fulfill({ status:500, body:'' })
    : route.fulfill({ json:{ athletes:[{ items:[{ id:'201', displayName:'Logan Couture', position:{ abbreviation:'C' } }] }] } }));
  await page.goto('/?view=bayarea#/t/nhl/18');
  const report = page.locator('.injury-report');
  await expect(report).toContainText('Logan Couture');
  await expect(report).toContainText('Long Term');
  for (const fail of ['roster', 'detail']) {
    failRoster = fail === 'roster'; failDetail = fail === 'detail';
    await page.getByRole('button', { name:'Refresh now' }).click();
    await expect(report).toContainText('Showing the last available report.');
    await expect(report).toContainText('Logan Couture');
    await expect(report).toContainText('Long Term');
    await expect(report).not.toContainText('No injuries reported');
    failRoster = failDetail = false;
    await page.getByRole('button', { name:'Refresh now' }).click();
    await expect(report).not.toContainText('Showing the last available report.');
  }
});

test('season results chart: bars by margin, solid home and outlined away, grouped by month, linking to the game', async ({ page }) => {
  await page.goto('/?view=bayarea#/');
  const r = await page.evaluate(() => {
    const side = (id, name, score) => ({ id, name, abbr:name.slice(0, 3).toUpperCase(), score:String(score) });
    const game = (id, date, home, a, b, detail = 'Final', state = 'post') => ({ id, date:new Date(date), state, detail, seasonType:2,
      home:home ? side('18', 'Sharks', a) : side('9', 'Opp' + id, b), away:home ? side('9', 'Opp' + id, b) : side('18', 'Sharks', a) });
    const games = [game('1', '2026-10-10T02:00:00Z', true, 4, 1), game('2', '2026-10-20T02:00:00Z', false, 2, 3, 'Final/OT'),
      game('3', '2026-11-02T02:00:00Z', true, 1, 6), game('4', '2026-11-05T02:00:00Z', false, 5, 4),
      game('5', '2026-11-08T02:00:00Z', true, 0, 0, 'Final', 'pre'), { ...game('6', '2026-09-28T02:00:00Z', true, 9, 0), seasonType:1 }];
    const el = document.createElement('div'); el.innerHTML = resultsChart(games, 'nhl', '18');
    const base = +el.querySelector('.rc-base').getAttribute('y1');
    const bars = [...el.querySelectorAll('.rc-bar')].map(a => {
      const r = a.querySelector('rect:not(.rc-hit)');
      return { href:a.getAttribute('href'), filled:r.getAttribute('fill') !== 'none', up:+r.getAttribute('y') + +r.getAttribute('height') <= base,
        h:+r.getAttribute('height'), tip:a.dataset.tip };
    });
    // a final with a missing score is left out, not a 0–0; in soccer, season type 1 is the regular season
    const noScore = { ...game('7', '2026-11-10T02:00:00Z', true, 0, 0), home:{ ...side('18', 'Sharks', 0), score:null } };
    const withNoScore = new DOMParser().parseFromString(resultsChart([...games, noScore], 'nhl', '18'), 'text/html').querySelectorAll('.rc-bar').length;
    const soccer = new DOMParser().parseFromString(resultsChart(games.map(g => ({ ...g, seasonType:1 })), 'usa.1', '18'), 'text/html').querySelectorAll('.rc-bar').length;
    return { bars, months:[...el.querySelectorAll('.rc-label')].map(t => t.textContent), sub:el.querySelector('.ov-sub').textContent,
      empty:resultsChart(games.slice(0, 1), 'nhl', '18'), withNoScore, soccer };
  });
  // preseason and unplayed games left out; wins up, losses down; home solid, away outlined
  expect(r.bars.map(b => [b.href, b.up, b.filled])).toEqual([['#/g/nhl/1', true, true], ['#/g/nhl/2', false, false], ['#/g/nhl/3', false, true], ['#/g/nhl/4', true, false]]);
  expect(r.bars[2].h).toBeGreaterThan(r.bars[0].h);   // lost by 5 is taller than won by 3
  expect(r.bars[1].tip).toMatch(/@ Opp2 · L 2–3 \(OT\)$/);
  expect(r.months).toEqual(['Oct', 'Nov']);
  expect(r.sub).toContain('home 1–1');
  expect(r.sub).toContain('away 1–1');
  expect(r.empty).toBe('');                             // one game isn't a chart
  expect(r.withNoScore).toBe(4);
  expect(r.soccer).toBe(5);                             // all five finals, the 9-0 type-1 game included
});
