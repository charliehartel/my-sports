const { test, expect } = require('@playwright/test');

const now = new Date('2026-11-30T21:00:00Z');
const day = 24 * 60 * 60 * 1000;
const date = offset => new Date(+now + day * offset).toISOString();
const sharks = { id:'18', abbreviation:'SJ', displayName:'San Jose Sharks' };
const quakes = { id:'191', abbreviation:'SJ', displayName:'San Jose Earthquakes' };
const opponent = { id:'333', abbreviation:'OPP', displayName:'Opponent' };

function event(id, team, offset, state = 'post', season = 2027, type = 2){
  return { id, date:date(offset), season:{ year:season, type }, competitions:[{
    status:{ type:{ state, completed:state === 'post', name:state === 'post' ? 'STATUS_FINAL' : 'STATUS_IN_PROGRESS' } },
    competitors:[{ team, homeAway:'home', score:'3', winner:true }, { team:opponent, homeAway:'away', score:'2' }],
  }] };
}
function log(names, games, team){
  return { names, events:Object.fromEntries(games.map(([id, offset, , club]) => [id, {
    gameDate:date(offset), team:{ id:club || team.id },
  }])), seasonTypes:[{ displayName:'Regular Season', categories:[{ events:games.map(([eventId, , stats]) => ({ eventId, stats })) }] }] };
}
function leader(id, name, vals){
  return { athlete:{ id, displayName:name }, statistics:[{ stats:Object.entries(vals).map(([name, value]) => ({ name, value })) }] };
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(now);
  await page.route(/^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//, route =>
    route.fulfill({ json:{ events:[], results:[], children:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route('**/news-data/news.json', route => route.fulfill({ json:{ items:[], sources:[] } }));
  await page.route('**/nhl-rookie-data/rookies.json', route => route.fulfill({ status:404 }));
});

test('team overview counts completed appearances for this team and shares game logs with previews', async ({ page }) => {
  const names = ['goals', 'assists', 'points'];
  let final = false, available = true, requests = 0;
  await page.route(/\/nhl\/teams\/18\/schedule\?/, route => route.fulfill({
    json:{ team:sharks, season:{ year:2027 }, events:route.request().url().includes('seasontype=2') ? [
      event('410', sharks, -8), event('411', sharks, -7), event('412', sharks, -6), event('413', sharks, -5),
      event('414', sharks, -3), event('415', sharks, -2), event('416', sharks, -.1, final ? 'post' : 'in'),
    ] : [] },
  }));
  await page.route(/\/nhl\/teams\/18\/athletes\/statistics\?/, route => route.fulfill({
    json:{ requestedSeason:{ year:2027 }, results:[{ name:'team', leaders:[
      leader('20', 'Ivar Stenberg', { points:18 }), leader('99', 'Another Skater', { points:9 }),
    ] }] },
  }));
  await page.route(/\/athletes\/99\/gamelog\?/, route => route.fulfill({ status:503 }));
  await page.route(/\/athletes\/20\/gamelog\?season=2027$/, route => {
    requests++;
    if (!available) return route.fulfill({ status:503 });
    return route.fulfill({ json:log(names, [
      ['410', -8, ['0', '0', '0']], ['411', -7, ['1', '0', '1']], ['412', -6, ['0', '0', '0'], '333'],
      ['414', -3, ['0', '1', '1']], ['414', -3, ['0', '1', '1']], ['415', -2, ['1', '1', '2']],
      ['416', -.1, ['0', '0', '0']],
    ], sharks) });
  });
  await page.goto('/?view=bayarea#/t/nhl/18');
  const panel = page.getByRole('region', { name:'Player streaks' });
  await expect(panel.getByText('3-game point streak (2 G, 2 A)')).toBeVisible();
  await expect(panel.getByText('Through Nov 28')).toBeVisible();
  await expect(panel.getByText('Some recent game data is unavailable.')).toBeVisible();
  const preview = await page.evaluate(async () => (await playerGameLog({
    league:'nhl', s:{ header:{ season:{ year:2027 } } }, comp:{ date:'2026-11-30T21:00:00Z' },
  }, '20')).length);
  expect(preview).toBe(7);
  expect(requests).toBe(1);

  available = false;
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(panel.getByText('Last available · Through Nov 28')).toBeVisible();
  await expect(panel.getByText('3-game point streak (2 G, 2 A)')).toBeVisible();

  available = true;
  final = true;
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(panel.getByText('Through Nov 30', { exact:true })).toBeVisible();
  await expect(panel.getByText(/point streak/)).toHaveCount(0);
});

test('basketball streaks skip a did-not-play row', async ({ page }) => {
  const warriors = { id:'9', abbreviation:'GS', displayName:'Golden State Warriors' };
  await page.route(/\/nba\/teams\/9\/schedule\?/, route => route.fulfill({ json:{
    team:warriors, season:{ year:2027 }, events:route.request().url().includes('seasontype=2')
      ? [-6, -5, -4, -3].map((offset, i) => event(String(501 + i), warriors, offset)) : [],
  } }));
  await page.route(/\/nba\/teams\/9\/athletes\/statistics\?/, route => route.fulfill({ json:{
    requestedSeason:{ year:2027 }, results:[{ name:'game', leaders:[leader('30', 'Stephen Curry', { avgPoints:25 })] }],
  } }));
  await page.route(/\/athletes\/30\/gamelog\?season=2027$/, route => route.fulfill({ json:log(['minutes', 'points'], [
    ['501', -6, ['32', '22']], ['502', -5, ['0', '0']], ['503', -4, ['31', '24']], ['504', -3, ['32', '25']],
  ], warriors) }));
  await page.goto('/?view=bayarea#/t/nba/9');
  const panel = page.getByRole('region', { name:'Player streaks' });
  await expect(panel.getByText('Stephen Curry')).toBeVisible();
  await expect(panel.getByText('20+ points in 3 straight games')).toBeVisible();
});

test('baseball shows the last completed season when the default schedule has moved on', async ({ page }) => {
  const giants = { id:'26', abbreviation:'SF', displayName:'San Francisco Giants' };
  await page.route(/\/mlb\/teams\/26\/schedule\?/, route => {
    const query = new URL(route.request().url()).searchParams;
    const year = query.has('season') ? 2026 : 2027;
    const events = year === 2026 && query.get('seasontype') === '2'
      ? [-60, -55, -50].map((offset, i) => event(String(701 + i), giants, offset, 'post', 2026)) : [];
    return route.fulfill({ json:{ team:giants, requestedSeason:{ year }, events } });
  });
  await page.route(/\/mlb\/teams\/26\/athletes\/statistics\?/, route => route.fulfill({ json:{
    requestedSeason:{ year:2026 }, results:[{ name:'pitching', leaders:[leader('40', 'Giants Pitcher', { gamesStarted:32 })] }],
  } }));
  await page.route(/\/athletes\/40\/gamelog\?season=2026$/, route => route.fulfill({ json:log(['innings', 'runs', 'strikeouts'], [
    ['701', -60, ['6', '0', '6']], ['702', -55, ['7', '0', '8']], ['703', -50, ['6', '0', '9']],
  ], giants) }));
  await page.goto('/?view=bayarea#/t/mlb/26');
  const panel = page.getByRole('region', { name:'Player streaks' });
  await expect(panel.getByText('2026 season · Through Oct 11')).toBeVisible();
  await expect(panel.getByText('3 straight scoreless outings')).toBeVisible();
  await expect(panel.getByText('6+ strikeouts in 3 straight outings')).toBeVisible();
});

test('soccer uses capped match lineups and skips unused substitutes', async ({ page }) => {
  const ids = Array.from({ length:9 }, (_, i) => String(601 + i));
  await page.route(/\/usa\.1\/teams\/191\/schedule$/, route => route.fulfill({ json:{
    team:quakes, season:{ year:2026 }, events:ids.map((id, i) => event(id, quakes, i - 10, 'post', 2026, 13846)),
  } }));
  const requested = [];
  await page.route(/\/usa\.1\/summary\?event=/, route => {
    const id = new URL(route.request().url()).searchParams.get('event');
    requested.push(id);
    return route.fulfill({ json:{ rosters:[{ team:quakes, roster:[{
      starter:id !== '607', athlete:{ id:'7', displayName:'Quakes Scorer' },
      stats:[{ name:'totalGoals', value:id === '607' ? 0 : 1 }, { name:'goalAssists', value:0 }],
    }, {
      starter:true, athlete:{ id:'8', displayName:'Quakes Midfielder' },
      stats:[{ name:'totalGoals', value:0 }, { name:'goalAssists', value:0 }],
    }] }] } });
  });
  await page.goto('/?view=bayarea#/t/usa.1/191');
  const panel = page.getByRole('region', { name:'Player streaks' });
  await expect(panel.getByText('goals in at least 7 straight appearances')).toBeVisible();
  expect(requested.sort()).toEqual(ids.slice(1));
});
