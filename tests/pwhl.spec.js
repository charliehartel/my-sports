const { test, expect } = require('@playwright/test');

const NOW = new Date('2026-12-05T23:50:00Z');
const DATE = '2026-12-06T00:00:00Z';
const GAME = '401935350';
const SJ = { id:'135286', abbreviation:'SJ', displayName:'San Jose Sea Lions', location:'San Jose', name:'Sea Lions', shortDisplayName:'Sea Lions' };
const MIN = { id:'135284', abbreviation:'MIN', displayName:'Minnesota Frost', location:'Minnesota', name:'Frost', shortDisplayName:'Frost' };
const season = { year:2027, type:2 };
const gamePath = `#/g/pwhl/${GAME}`;
const teamPath = `#/t/pwhl/${SJ.id}`;
const stats = values => Object.entries(values).map(([name, value]) => ({ name, value, displayValue:String(value) }));
const standing = (team, values) => ({ team, stats:stats(values) });
function event(state){
  const live = state === 'in', final = state === 'post';
  const detail = live ? '12:34 - 2nd' : final ? 'Final/OT' : '12/5 - 7:00 PM EST';
  const status = { period:live ? 2 : final ? 4 : 0, type:{ state, shortDetail:detail, detail, completed:final,
    name:live ? 'STATUS_IN_PROGRESS' : final ? 'STATUS_FINAL' : 'STATUS_SCHEDULED' } };
  const competitor = (team, home) => ({ team, homeAway:home ? 'home' : 'away', winner:final && home,
    score:final && home ? '2' : '1', linescores:state === 'pre' ? [] : [{ value:home ? 1 : 0 }, { value:home ? 0 : 1 },
      ...(final ? [{ value:0 }, { value:home ? 1 : 0 }] : [])] });
  return { id:GAME, date:DATE, season, status, competitions:[{ id:GAME, date:DATE, status,
    competitors:[competitor(MIN, false), competitor(SJ, true)] }] };
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time:NOW });
  await page.route(/^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//, route => route.fulfill({ json:{ events:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route(/raw\.githubusercontent\.com\/.*news\.json/, route => route.fulfill({ json:{ items:[] } }));
});

test('Bay Area uses the team schedule and daily scoreboard, with live hockey game details', async ({ page }) => {
  let state = 'pre', playsReady = false;
  const paths = [];
  await page.route(/site\.api\.espn\.com\/apis\/site\/v2\/sports\/hockey\/pwhl\//, route => {
    const url = new URL(route.request().url());
    const path = url.pathname.split('/pwhl/')[1];
    paths.push(path + url.search);
    if (path === 'scoreboard') return route.fulfill({ json:{ season, day:{ date:'2026-12-05' }, events:[event(state)] } });
    if (path === `teams/${SJ.id}/schedule`) return route.fulfill({ json:{ team:SJ, season,
      events:url.searchParams.get('seasontype') === '2' ? [event('pre')] : [] } });
    if (path === 'summary') return route.fulfill({ json:{ header:{ season, competitions:event(state).competitions },
      boxscore:{ players:[SJ, MIN].map(team => ({ team, statistics:[{ name:'skaters', athletes:[] }] })) },
      plays:playsReady ? [{ id:'10', type:{ text:'Goal' }, text:'San Jose scores', scoringPlay:true, period:{ number:2 },
        clock:{ displayValue:'12:34' }, team:SJ, awayScore:1, homeScore:1 }] : [] } });
    return route.fulfill({ status:404 });
  });
  await page.goto('/?view=bayarea#/');
  await expect(page.locator(`.qteam[href="${teamPath}"] .qname`)).toHaveText('Sea Lions');
  const card = page.locator(`.card[href="${gamePath}"]`);
  await expect(card).toContainText('Frost');
  await expect(card).toContainText('Sea Lions');
  await expect(card).toContainText('4:00 PM');
  expect(paths).toEqual(expect.arrayContaining(['scoreboard', `teams/${SJ.id}/schedule?seasontype=2`]));

  state = 'in';
  await page.clock.fastForward(31_000);
  await expect(card.locator('.status-live')).toHaveText('12:34 - 2nd');
  await card.click();
  await expect(page.getByRole('tab', { name:'Gamecast' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.line th')).toHaveText(['', '1', '2', '3', 'T']);
  await expect(page.getByText('Live game details are unavailable from ESPN.')).toBeVisible();
  await expect(page.getByRole('link', { name:'PWHL broadcast listings' })).toBeVisible();

  playsReady = true;
  await page.clock.fastForward(6_000);
  await expect(page.getByRole('heading', { name:/Latest plays/ })).toBeVisible();
  await expect(page.locator('.plays .clk').first()).toHaveText('2nd 12:34');
  await page.getByRole('tab', { name:'Play-by-Play' }).click();
  await expect(page.getByRole('button', { name:'2nd' })).toBeVisible();
  await expect(page.getByText('San Jose scores')).toBeVisible();

  state = 'post';
  await page.clock.fastForward(6_000);
  await expect(page.locator('.score-hero .st')).toHaveText('Final/OT');
  await expect(page.locator('.line th')).toHaveText(['', '1', '2', '3', 'OT', 'T']);
  await page.getByRole('tab', { name:'Box Score' }).click();
  await expect(page.getByText("Box score isn't available yet.")).toBeVisible();
  expect(paths.every(path => !path.includes('dates='))).toBe(true);
});

test('Sea Lions overview, conference standings and empty roster use the available feed', async ({ page }) => {
  const west = { name:'Western Conference', standings:{ entries:[
    standing(SJ, { gamesPlayed:10, wins:4, OTWins:2, OTLosses:1, losses:3, points:17, streak:'W2' }),
    standing(MIN, { gamesPlayed:10, wins:5, OTWins:0, OTLosses:1, losses:4, points:16 }),
    ...[3, 4, 5].map(n => standing({ id:String(n), shortDisplayName:`Club ${n}` }, { gamesPlayed:10, points:12-n })),
  ] } };
  await page.route(/\/pwhl\/standings\?/, route => route.fulfill({ json:{ season, children:[west] } }));
  await page.route(/\/pwhl\/scoreboard(?:\?|$)/, route => route.fulfill({ json:{ season, day:{ date:'2026-12-05' },
    leagues:[{ calendar:['2026-12-05T08:00:00Z','2026-12-06T08:00:00Z'] }], events:[event('pre')] } }));
  await page.route(/\/pwhl\/teams\/135286\/schedule\?/, route => route.fulfill({ json:{ team:SJ, season,
    events:route.request().url().includes('seasontype=2') ? [event('pre')] : [] } }));
  await page.route(/\/pwhl\/teams\/135286\/roster$/, route => route.fulfill({ json:{ team:SJ, athletes:[] } }));
  await page.goto('/?view=bayarea' + teamPath);
  await expect(page.locator('.team-hero')).toContainText('San Jose Sea Lions');
  await expect(page.locator('.team-hero')).toContainText('4-2-1-3 · 17 PTS');
  await expect(page.locator('.overview-ranks')).toContainText('Western Conference');
  await expect(page.locator(`.srow[href="${gamePath}"]`)).toContainText('Frost');
  await expect(page.getByRole('tab', { name:'Team Stats' })).toHaveCount(0);

  await page.getByRole('tab', { name:'Standings' }).click();
  const table = page.locator('table.stand');
  await expect(table.locator('th').nth(3)).toHaveText('OTW');
  await expect(table.locator('tr.me td').nth(3)).toHaveText('2');
  await expect(table.locator('tr.me td').nth(4)).toHaveText('1');
  await expect(table.locator('tr.cut')).toHaveAttribute('data-cut', 'Playoffs');
  await page.getByRole('tab', { name:'Roster' }).click();
  await expect(page.getByRole('link', { name:'View the official Sea Lions roster' })).toBeVisible();

  await page.getByRole('button', { name:/menu/i }).click();
  await page.locator('a[data-league="pwhl"]').click();
  await expect(page.getByRole('tab')).toHaveText(['Schedule', 'Standings']);
  await expect(page.locator(`.card[href="${gamePath}"]`)).toBeVisible();
  await page.getByRole('button', { name:'Next day' }).click();
  await expect(page.locator('.boardlabel')).toContainText('Dec 6');
});
