// Home card standings after a game ends: ESPN can update standings well after the final, so the card checks again
// every minute until its standings count the finished game.
const { test, expect } = require('./helpers');

test('NHL league schedule advances streaks through a final while the standings catch up', async ({ page }) => {
  const now = new Date('2026-12-17T04:47:00Z');
  await page.clock.install({ time:now });
  const away = { id:'12', abbreviation:'NYI', displayName:'New York Islanders' };
  const home = { id:'17', abbreviation:'COL', displayName:'Colorado Avalanche' };
  const id = '401892943', date = '2026-12-17T02:00:00Z';
  const competitors = [
    { homeAway:'away', team:away, score:'3', winner:false, records:[{ type:'ytd', summary:'15-12-7' }] },
    { homeAway:'home', team:home, score:'5', winner:true, records:[{ type:'ytd', summary:'21-9-4' }] },
  ];
  const event = { id, date, season:{ year:2027, type:2 }, competitions:[{
    date, competitors, status:{ type:{ name:'STATUS_FINAL', state:'post', completed:true, shortDetail:'Final' } },
  }] };
  let fresh = false, calls = 0;
  const entry = (team, wins, losses, otLosses, streak) => ({ team, stats:[
    { name:'wins', value:wins }, { name:'losses', value:losses }, { name:'otLosses', value:otLosses },
    { name:'gamesPlayed', value:wins + losses + otLosses }, { name:'streak', displayValue:streak },
  ] });
  await page.route(/site\.api\.espn\.com/, route => {
    const url = route.request().url();
    if (/\/nhl\/scoreboard/.test(url)) return route.fulfill({ json:{ day:{ date:'2026-12-16' }, events:[event] } });
    if (/\/nhl\/standings/.test(url)) {
      calls++;
      return route.fulfill({ json:{ season:{ year:2027 }, children:[
        { name:'Metropolitan Division', standings:{ entries:[entry(away, 15, fresh ? 12 : 11, 7, fresh ? 'L1' : 'W1')] } },
        { name:'Central Division', standings:{ entries:[entry(home, fresh ? 21 : 20, 9, 4, fresh ? 'W1' : 'L3')] } },
      ] } });
    }
    return route.fulfill({ json:{ events:[] } });
  });
  await page.goto('/?view=bayarea#/l/nhl');
  const card = page.locator(`.card[href="#/g/nhl/${id}"]`);
  await expect(card.locator('.sc')).toHaveText(['3', '5']);
  const labels = ['1st in Metro · Lost last game', '1st in Central · Won last game'];
  await expect(card.locator('.tsub')).toHaveText(labels);
  expect(calls).toBe(1);
  fresh = true;
  await page.clock.fastForward(61_000);
  await expect.poll(() => calls).toBe(2);
  await expect.poll(() => page.evaluate(() => cardStandingsBehind(lview.board.games[0]))).toBe(false);
  await expect(card.locator('.tsub')).toHaveText(labels);
  await page.clock.fastForward(61_000);
  expect(calls).toBe(2);
});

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
  const r = await page.evaluate(() => ['1-1-0', '14-18-3', '10-5', '', 'abc', undefined, '18-18-3, 39 PTS', '1-0-2-3, 5 PTS', '18-18-3 · 39 PTS', '18-18-3, PTS'].map(recordGames));
  expect(r).toEqual([2, 35, 15, null, null, null, 39, 6, 39, null]);
});

// ESPN's NHL and PWHL scoreboard records carry points: the streak still rolls through the final
test('final hockey cards keep the streak when the record carries points', async ({ page }) => {
  await page.route(/site\.api\.espn\.com/, route => route.fulfill({ json:{ events:[] } }));
  await page.goto('/#/');
  await page.waitForFunction(() => typeof cardStreak === 'function');
  const r = await page.evaluate(() => {
    const g = (league, rec) => {
      const s = { id:'18', score:2, winner:true, record:rec }, o = { id:'22', score:1, winner:false, record:'' };
      return [{ league, state:'post', completed:true, seasonType:2, away:s, home:o }, s];
    };
    const row = (code, gp) => ({ streak:streakText(code), streakCode:code, gp });
    const [counted, s1] = g('nhl', '18-18-3, 39 PTS'), [behind, s2] = g('nhl', '18-18-3, 39 PTS'), [pwhl, s3] = g('pwhl', '1-0-2-3, 5 PTS');
    return [cardStreak(counted, s1, row('W4', 39)), cardStreak(behind, s2, row('W3', 38)), cardStreak(pwhl, s3, row('W1', 6))];
  });
  expect(r).toEqual(['Won 4 straight', 'Won 4 straight', 'Won last game']);
});

test('final NHL and soccer cards show points, from the scoreboard until the standings count the game', async ({ page }) => {
  await page.route(/site\.api\.espn\.com/, route => route.fulfill({ json:{ events:[] } }));
  await page.goto('/#/');
  await page.waitForFunction(() => typeof teamRow === 'function');
  const r = await page.evaluate(() => {
    const text = html => { const el = document.createElement('div'); el.innerHTML = html; return el.querySelector('.rec').textContent; };
    const team = { league:'nhl', color:'#000' };
    const g = { league:'nhl', season:2027, seasonType:2, state:'post', date:new Date(Date.now() - 3 * 3600e3), team,
      away:{ id:'1', record:'18-13-1', score:'1', name:'Bruins', abbr:'BOS' }, home:{ id:'7', record:'25-4-3', score:'4', name:'Hurricanes', abbr:'CAR' } };
    const key = cardStandingsKey(g), before = cardStandings.get(key);
    const out = { none:text(teamRow(g.away, g)) };
    // standings from before the game (31 played): the scoreboard's record, with points
    cardStandings.set(key, { at:Date.now(), value:new Map([['1', { record:'18-12-1, 37 PTS', gp:31 }], ['7', { record:'24-4-3, 51 PTS', gp:31 }]]) });
    out.behind = [text(teamRow(g.away, g)), text(teamRow(g.home, g))];
    // standings that count it
    cardStandings.set(key, { at:Date.now(), value:new Map([['1', { record:'18-13-1, 37 PTS', gp:32 }], ['7', { record:'25-4-3, 53 PTS', gp:32 }]]) });
    out.current = [text(teamRow(g.away, g)), text(teamRow(g.home, g))];
    if (before) cardStandings.set(key, before); else cardStandings.delete(key);
    out.parse = [['nhl', '18-13-1'], ['usa.1', '10-4-1'], ['nba', '10-4'], ['nhl', ''], ['nhl', '1-2']].map(([l, rec]) => scoreboardPointsRecord(l, rec));
    return out;
  });
  expect(r.none).toBe('18-13-1, 37 PTS'); // no standings loaded yet
  expect(r.behind).toEqual(['18-13-1, 37 PTS', '25-4-3, 53 PTS']);
  expect(r.current).toEqual(['18-13-1, 37 PTS', '25-4-3, 53 PTS']);
  expect(r.parse).toEqual(['18-13-1, 37 PTS', '10-1-4, 34 PTS', '', '', '']);
});
