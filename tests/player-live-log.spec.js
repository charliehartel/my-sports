const { test, expect } = require('@playwright/test');

const NOW = Date.parse('2026-12-05T01:00:00Z');
const HOME = { id:'12', abbreviation:'NYI' }, AWAY = { id:'18', abbreviation:'SJ' };
const EVENT = '401892855';
const api = /^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//;
const started = new Date(NOW - 30*60e3).toISOString();
const oldDate = new Date(NOW - 24*3600e3).toISOString();
const status = state => ({ state, completed:state === 'post', name:state === 'pre' ? 'STATUS_SCHEDULED' : undefined });
const competition = (state, home = HOME, away = AWAY) => ({ date:started, status:{ type:status(state) }, competitors:[
  { team:home, homeAway:'home', score:'1', winner:state === 'post' ? false : undefined },
  { team:away, homeAway:'away', score:'3', winner:state === 'post' ? true : undefined },
] });
const box = (team, keys, stats, extra) => ({ team, statistics:[{ keys, labels:keys.map(k => k.toUpperCase()),
  athletes:[{ athlete:{ id:'42' }, stats, ...extra }],
}] });

test('live hockey stats update in place and give way to one official final row', async ({ page }) => {
  await page.clock.install({ time:new Date(NOW) });
  let state = 'in', assists = '1', official = false, fail = false, summaryCalls = 0, logCalls = 0, boardCalls = 0;
  const names = ['goals', 'assists', 'points', 'timeOnIcePerGame', 'gameWinningGoals'];
  await page.route(api, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/athletes/42')) return route.fulfill({ json:{ athlete:{ id:'42', displayName:'Test Skater', team:AWAY } } });
    if (path.endsWith('/scoreboard')) {
      boardCalls++;
      return route.fulfill({ json:{ events:[{ id:EVENT, date:started, competitions:[competition(state)] }] } });
    }
    if (path.endsWith('/summary')) {
      summaryCalls++;
      if (fail) return route.fulfill({ status:503 });
      return route.fulfill({ json:{ header:{ competitions:[competition(state)] }, boxscore:{ players:[
        box(AWAY, ['goals', 'assists', 'timeOnIce'], ['0', assists, '11:35']),
      ] } } });
    }
    if (path.endsWith('/gamelog')) {
      logCalls++;
      const events = [{ eventId:'4009', stats:['1', '0', '1', '19:15', '0'] }];
      if (official) events.unshift({ eventId:EVENT, stats:['0', '3', '3', '17:12', '0'] });
      return route.fulfill({ json:{ names, labels:['G', 'A', 'PTS', 'TOI/G', 'GWG'],
        events:{ 4009:{ gameDate:oldDate, gameResult:'W', opponent:{ abbreviation:'COL' } },
          ...(official ? { [EVENT]:{ gameDate:started, gameResult:'W', score:'3-1', opponent:HOME } } : {}) },
        seasonTypes:[{ displayName:'Regular Season', categories:[{ type:'event', events }] }],
      } });
    }
    return route.fulfill({ json:{ events:[] } });
  });
  await page.goto('/#/p/nhl/42');
  const row = page.locator('.player-game-log tbody tr').filter({ has:page.getByRole('link', { name:/NYI/ }) });
  const stats = row.locator('td').filter({ hasNot:page.locator('a') });
  await expect(row).toContainText('Live');
  await expect(row).toContainText('3–1');
  await expect(row.getByRole('link')).toHaveAttribute('href', `#/g/nhl/${EVENT}`);
  await expect(stats).toHaveText(['0', '1', '1', '11:35', '—']);
  await expect(page.locator('.player-game-log tbody tr')).toHaveCount(2);
  expect([summaryCalls, boardCalls, logCalls]).toEqual([1, 1, 1]);

  const advance = async ms => page.clock.fastForward(ms + 1000);
  assists = '2';
  await advance(30_000);
  await expect(stats).toHaveText(['0', '2', '2', '11:35', '—']);
  expect([summaryCalls, boardCalls, logCalls]).toEqual([2, 1, 1]);

  fail = true;
  await advance(30_000);
  await expect.poll(() => summaryCalls).toBe(3);
  await expect(row).toContainText('Live');
  await expect(stats).toHaveText(['0', '2', '2', '11:35', '—']);

  state = 'post';
  fail = false;
  assists = '3';
  await advance(60_000);
  await expect(row).not.toContainText('Live');
  await expect(stats).toHaveText(['0', '3', '3', '11:35', '—']);
  await expect.poll(() => logCalls).toBe(2);

  // Refreshing the page while ESPN's game log is behind should preserve the final row and retry.
  const redraw = page.waitForResponse('**/gamelog');
  await page.locator('#refresh').click();
  await redraw;
  await expect(stats).toHaveText(['0', '3', '3', '11:35', '—']);
  expect(logCalls).toBe(3);
  official = true;
  await advance(60_000);
  await expect(stats).toHaveText(['0', '3', '3', '17:12', '0']);
  await expect(row).toHaveCount(1);
  await expect(page.getByRole('heading', { name:'Last 2 games' })).toBeVisible();
});

test('waits for a basketball appearance and can show a debut without a historical log', async ({ page }) => {
  await page.clock.install({ time:new Date(NOW) });
  let played = false;
  const keys = ['minutes', 'points', 'rebounds', 'fieldGoalsMade-fieldGoalsAttempted'];
  await page.route(api, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/athletes/42')) return route.fulfill({ json:{ athlete:{ id:'42', displayName:'Debut Player', team:AWAY } } });
    if (path.endsWith('/scoreboard')) return route.fulfill({ json:{ events:[{ id:EVENT, date:started, competitions:[competition('in')] }] } });
    if (path.endsWith('/summary')) return route.fulfill({ json:{ header:{ competitions:[competition('in')] }, boxscore:{ players:[
      box(AWAY, keys, played ? ['4', '2', '2', '1-2'] : ['0', '0', '0', '0-0'], { didNotPlay:!played }),
    ] } } });
    return route.fulfill({ json:{ events:[] } });
  });
  const initial = page.waitForResponse('**/summary?event=*');
  await page.goto('/#/p/nba/42');
  await initial;
  await expect(page.locator('.player-game-log tbody tr')).toHaveCount(0);
  played = true;
  await page.clock.fastForward(31_000);
  const current = page.locator('tr.player-live-game');
  await expect(current).toHaveCount(1);
  await expect(page.locator('.player-game-log th')).toHaveText(['Game', 'MINUTES', 'POINTS', 'REBOUNDS', 'FIELDGOALSMADE-FIELDGOALSATTEMPTED', 'FG%']);
  await expect(current.locator('td').last()).toHaveText('50.0');
});

test('maps soccer, football and pitcher stats to their corresponding game-log columns', async ({ page }) => {
  await page.route(api, route => route.fulfill({ json:{ events:[] } }));
  await page.goto('/');
  const rows = await page.evaluate(({ started }) => {
    const team = { id:'a', abbreviation:'AWY' }, home = { id:'b', abbreviation:'HOM' };
    const comp = { date:started, competitors:[{ team, homeAway:'away', score:1 }, { team:home, homeAway:'home', score:2 }] };
    const check = (league, names, data) => playerCurrentRow({ league, id:'42', bio:{ team }, log:{ names, labels:names } },
      { header:{ competitions:[comp] }, ...data }, '100', true)?.stats;
    const group = (name, keys, stats, type) => ({ name, type, keys, athletes:[{ athlete:{ id:42 }, stats }] });
    const box = groups => ({ boxscore:{ players:[{ team, statistics:groups }] } });
    return {
      soccer:check('usa.1', ['totalGoals', 'goalAssists'], { rosters:[{ team, roster:[{ athlete:{ id:42 }, subbedIn:true,
        stats:[{ name:'totalGoals', displayValue:'0' }, { name:'goalAssists', displayValue:'1' }] }] }] }),
      football:check('nfl', ['completions', 'passingAttempts', 'completionPct', 'interceptions'], box([
        group('interceptions', ['interceptions'], ['1']), group('passing', ['completions/passingAttempts', 'interceptions'], ['9/10', '0']),
      ])),
      pitcher:check('mlb', ['innings', 'hits', 'runs', 'strikeouts'], box([
        group(null, ['hits', 'runs', 'atBats'], ['2', '1', '2'], 'batting'),
        group(null, ['fullInnings.partInnings', 'hits', 'runs', 'strikeouts'], ['2.1', '3', '0', '4'], 'pitching'),
      ])),
    };
  }, { started });
  expect(rows).toEqual({ soccer:['0', '1'], football:['9', '10', '90.0', '0'], pitcher:['2.1', '3', '0', '4'] });
});
