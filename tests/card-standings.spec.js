// Home card standings after a game ends: ESPN can update standings well after the final, so the card checks again
// every minute until its standings count the finished game.
const { test, expect } = require('./helpers');

test('home card standings catch up after a final', async ({ page }) => {
  await page.clock.install({ time:new Date('2026-12-10T07:30:00Z') });
  let fresh = false, third = false, calls = 0;
  const entry = (id, name, gp, wins, losses) => ({ team:{ id, displayName:name },
    stats:[['gamesPlayed', gp], ['wins', wins], ['otWins', 0], ['otLosses', 0], ['losses', losses], ['points', 3 * wins]].map(([name, value]) => ({ name, value, displayValue:String(value) })) });
  await page.route(/site\.api\.espn\.com/, route => {
    const url = route.request().url();
    if (/\/pwhl\/standings/.test(url)) {
      calls++;
      return route.fulfill({ json:{ season:{ year:2027 }, children:[{ name:'Western Conference', standings:{ entries:[
        entry('135284', 'Seattle Torrent', third ? 3 : fresh ? 2 : 1, third ? 2 : fresh ? 1 : 0, 1),
        entry('135286', 'San Jose Sea Lions', third ? 3 : fresh ? 2 : 1, 0, third ? 3 : fresh ? 2 : 1)] } }] } });
    }
    return route.fulfill({ json:{ events:[] } });
  });
  await page.goto('/#/');
  await page.waitForFunction(() => typeof fillCardStandings === 'function');
  const run = () => page.evaluate(async () => {
    const side = (id, record, score, winner) => ({ id, record, score, winner, abbr:'X', name:'X', short:'X' });
    const g = { league:'pwhl', season:2027, seasonType:2, state:'post', date:new Date('2026-12-10T03:00:00Z'),
      away:side('135284', '1-1-0', '5', true), home:side('135286', '0-2-0', '1', false) };
    window.__g = g;
    await fillCardStandings([g]);
    const v = cardStandings.get(cardStandingsKey(g)).value;
    return { sea:v.get('135284').record, sj:v.get('135286').record, behind:cardStandingsBehind(g) };
  });
  // the scoreboard says each team has played 2; the standings still say 1
  expect(await run()).toEqual({ sea:'0-0-0-1 · 0 PTS', sj:'0-0-0-1 · 0 PTS', behind:true });
  expect(calls).toBe(1);
  // ESPN catches up; a minute later the card's standings do too, without waiting out the usual 30 minutes
  fresh = true;
  await page.clock.fastForward(61_000);
  await expect.poll(() => calls).toBe(2);
  await expect.poll(() => page.evaluate(() => cardStandings.get(cardStandingsKey(window.__g)).value.get('135286').record)).toBe('0-0-0-2 · 0 PTS');
  const after = await page.evaluate(() => { const v = cardStandings.get(cardStandingsKey(window.__g)).value; return { sea:v.get('135284').record, sj:v.get('135286').record, behind:cardStandingsBehind(window.__g) }; });
  expect(after.sj).toBe('0-0-0-2 · 0 PTS');
  expect(after.sea).toMatch(/^1-0-0-1/);
  expect(after.behind).toBe(false);
  // the next game ends, and the standings lag again; another league's cards filling in meanwhile doesn't cancel the
  // check (Home fills each league's cards separately)
  await page.clock.fastForward(61_000);
  await page.evaluate(() => { window.__g = { ...window.__g, away:{ ...window.__g.away, record:'2-1-0' }, home:{ ...window.__g.home, record:'0-3-0' } };
    return fillCardStandings([window.__g]); });
  expect(calls).toBe(3);
  expect(await page.evaluate(() => cardStandingsBehind(window.__g))).toBe(true);
  await page.evaluate(() => fillCardStandings([{ league:'nba', season:2027, seasonType:2, state:'pre', date:new Date(Date.now() + 864e5),
    away:{ id:'9', record:'' }, home:{ id:'13', record:'' } }]));
  third = true;
  await page.clock.fastForward(61_000);
  await expect.poll(() => calls).toBe(4);
  await expect.poll(() => page.evaluate(() => cardStandingsBehind(window.__g))).toBe(false);
  // caught up: no more minute-by-minute checks
  await page.clock.fastForward(5 * 60_000);
  expect(calls).toBe(4);
});

test('scoreboard records count games', async ({ page }) => {
  await page.route(/site\.api\.espn\.com/, route => route.fulfill({ json:{ events:[] } }));
  await page.goto('/#/');
  await page.waitForFunction(() => typeof recordGames === 'function');
  const r = await page.evaluate(() => ['1-1-0', '14-18-3', '10-5', '', 'abc', undefined].map(recordGames));
  expect(r).toEqual([2, 35, 15, null, null, null]);
});
