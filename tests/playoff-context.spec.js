const { test, expect } = require('@playwright/test');

const NOW = new Date('2026-12-01T21:00:00Z');
const MLS_GAME = '401933715';
const QUAKES = { id:'191', abbreviation:'SJ', displayName:'San Jose Earthquakes', shortDisplayName:'San Jose' };
const DYNAMO = { id:'6077', abbreviation:'HOU', displayName:'Houston Dynamo FC', shortDisplayName:'Houston' };

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.route(/^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//, route => route.fulfill({ json:{ events:[], children:[], results:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route(/raw\.githubusercontent\.com/, route => route.fulfill({ status:404 }));
});

test('MLS Game 3 shows the playoff series on Home, the team schedule, and the game header', async ({ page }) => {
  const date = '2026-12-03T03:00Z';
  const competitors = [{ team:DYNAMO, homeAway:'away' }, { team:QUAKES, homeAway:'home' }];
  const series = { title:'Playoff Series', totalCompetitions:3 };
  const comp = { id:MLS_GAME, date, competitors, status:{ type:{ state:'pre', name:'STATUS_SCHEDULED' } },
    notes:[{ headline:'Series tied 1-1' }], series };
  const playoff = { id:MLS_GAME, date, season:{ year:2026, type:13835, slug:'western-conference-playoffs---round-one' }, competitions:[comp] };
  const regular = { ...playoff, id:'765432', season:{ year:2026, type:13846, slug:'regular-season' },
    competitions:[{ date, competitors, status:comp.status }] };
  const gameIds = ['401933738', '401933724', MLS_GAME];
  const prior = (id, winner) => ({ id, statusType:{ state:'post', completed:true },
    competitors:competitors.map(side => ({ ...side, winner:side.team.id === winner })) });
  let seriesText = 'series tied 1-1';
  const summary = () => ({ header:{ id:MLS_GAME, season:{ year:2026, type:13835, name:'2026 MLS, Western Conference Playoffs - Round One' },
    competitions:[{ ...comp, series:[{ ...series, type:'playoff', description:'Western Conference Playoffs - Round One',
      summary:seriesText, events:gameIds.map(id => ({ id })) }] }] },
    seasonseries:[{ type:'head-to-head', summary:'SJ leads series 3-1-1',
      events:[prior(gameIds[1], DYNAMO.id), prior('unrelated', QUAKES.id), prior(gameIds[0], QUAKES.id)] }] });
  let summaryCalls = 0, regularCalls = 0;
  await page.route(/\/usa\.1\/scoreboard$/, route => route.fulfill({ json:{ events:[playoff, regular] } }));
  await page.route(/\/usa\.1\/teams\/191\/schedule$/, route => route.fulfill({ json:{
    team:QUAKES, season:{ year:2026 }, events:[regular],
  } }));
  await page.route(/\/usa\.1\/summary\?event=401933715$/, route => { summaryCalls++; return route.fulfill({ json:summary() }); });
  await page.route(/\/usa\.1\/summary\?event=765432$/, route => { regularCalls++; return route.abort(); });

  const label = 'Playoffs · Western Conference First Round · Game 3 · Series tied 1–1';
  await page.goto('/?view=bayarea#/');
  await expect(page.locator('.card[href="#/g/usa.1/401933715"] .playoff-meta')).toHaveText(label);
  await expect(page.locator('.card[href="#/g/usa.1/765432"] .playoff-meta')).toHaveCount(0);
  await page.getByRole('navigation', { name:'Team pages' }).getByRole('link', { name:/Earthquakes/ }).click();
  const scheduleLink = page.getByRole('tab', { name:'Schedule', exact:true });
  await scheduleLink.click();
  const row = page.locator('.srow[href="#/g/usa.1/401933715"]');
  await expect(row.locator('.playoff-meta')).toHaveText(label);
  expect(summaryCalls).toBe(1);
  expect(regularCalls).toBe(0);
  await row.click();
  await expect(page.locator('.score-hero .playoff-meta')).toHaveText(label);
  await expect(page.getByRole('heading', { name:'Head-to-head' })).toBeVisible();
  await expect(page.locator('.score-hero')).not.toContainText('SJ leads series 3-1-1');
  await page.setViewportSize({ width:320, height:800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.clock.setFixedTime(new Date('2026-12-03T04:30Z'));
  comp.status.type = { state:'in', shortDetail:"72'" };
  comp.competitors = competitors.map(side => ({ ...side, score:side.team.id === QUAKES.id ? '2' : '1', winner:false }));
  seriesText = 'SJ wins series 2-1'; // The series feed advances early, even on a fresh page.
  await page.reload();
  await expect(page.locator('.score-hero .playoff-meta')).toHaveText(label);

  comp.status.type = { state:'post', completed:true, name:'STATUS_FINAL', shortDetail:'FT-Pens' };
  comp.competitors = competitors.map(side => ({ ...side, score:'2', winner:side.team.id === QUAKES.id }));
  seriesText = 'Series tied 1-1'; // The confirmed shootout result gets counted even if the series feed lags.
  await page.getByRole('button', { name:'Refresh now' }).click();
  const finalLabel = 'Playoffs · Western Conference First Round · Game 3 · SJ wins series 2–1';
  await expect(page.locator('.score-hero .playoff-meta')).toHaveText(finalLabel);
  seriesText = 'SJ wins series 2-1';
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('.score-hero .playoff-meta')).toHaveText(finalLabel);
  await page.goto('/?view=bayarea#/');
  await expect(page.locator('.card[href="#/g/usa.1/401933715"] .playoff-meta')).toHaveText(finalLabel);
  await page.goto('/?view=bayarea#/t/usa.1/191/schedule');
  await expect(row.locator('.playoff-meta')).toHaveText(finalLabel);
});

test('a direct NFL playoff game fills in its round without inventing a game number or series score', async ({ page }) => {
  const id = '401772986', date = '2026-01-25T20:00Z', season = { year:2025, type:3 };
  const comp = { date, status:{ type:{ state:'pre', name:'STATUS_SCHEDULED' } }, competitors:[
    { team:{ id:'17', abbreviation:'NE', displayName:'Patriots' }, homeAway:'away' },
    { team:{ id:'7', abbreviation:'DEN', displayName:'Broncos' }, homeAway:'home' },
  ] };
  await page.route(/\/nfl\/summary\?event=401772986$/, route => route.fulfill({ json:{ header:{ id, season, competitions:[comp] } } }));
  await page.route(/\/nfl\/scoreboard\?dates=20260125$/, route => route.fulfill({ json:{ events:[
    { id, date, season, competitions:[{ ...comp, notes:[{ headline:'AFC Championship' }] }] },
  ] } }));
  await page.goto('/#/g/nfl/401772986');
  await expect(page.locator('.score-hero .playoff-meta')).toHaveText('Playoffs · AFC Championship');
  const saved = await page.evaluate(() => {
    const event = { id:'9', date:'2026-09-30T00:00Z', season:{ type:3 }, competitions:[{
      notes:[{ headline:'NLDS - Game 2' }], series:{ type:'playoff', summary:'LAD leads series 1-0' },
    }] };
    return { round:playoffOf(savedEvent(event)),
      regular:playoffOf({ season:{ type:2 }, competitions:[{ notes:[{ headline:'Super Bowl rematch' }] }] }) };
  });
  expect(saved.round).toMatchObject({ round:'NL Division Series', game:2, status:'LAD leads series 1–0' });
  expect(saved.regular).toBeNull();
});

test('series scores supplied by summaries refresh on a final and after the cache expires', async ({ page }) => {
  let status = 'Series tied 1-1', calls = 0;
  await page.route(/\/usa\.1\/summary\?event=401933715$/, route => {
    calls++;
    return route.fulfill({ json:{ header:{ id:MLS_GAME, season:{ type:13835 }, competitions:[{
      competitors:[{ team:DYNAMO }, { team:QUAKES }],
      series:[{ type:'playoff', description:'Western Conference Playoffs - Round One', summary:status, totalCompetitions:3 }],
    }] } } });
  });
  await page.goto('/?view=bayarea#/');
  const refresh = (state, winner) => page.evaluate(async ({ state, id, winner }) => {
    const g = { id, league:'usa.1', state, officialFinal:state === 'post',
      home:{ id:'191', abbr:'SJ', winner:winner === '191' }, away:{ id:'6077', abbr:'HOU', winner:winner === '6077' },
      playoff:{ round:'Western Conference First Round', game:3, multiple:true } };
    await fillPlayoffDetails([g], () => {});
    const label = document.createElement('div');
    label.innerHTML = playoffLabel(g);
    return label.textContent;
  }, { state, id:MLS_GAME, winner });
  expect(await refresh('pre')).toContain('Series tied 1–1');
  expect(await refresh('pre')).toContain('Series tied 1–1');
  expect(calls).toBe(1);
  status = 'SJ wins series 2-1';
  expect(await refresh('post', '191')).toContain('SJ wins series 2–1');
  expect(calls).toBe(2);
  await page.clock.setFixedTime(new Date(+NOW + 31 * 60e3));
  status = 'HOU wins series 2-1';
  expect(await refresh('post', '6077')).toContain('HOU wins series 2–1');
  expect(calls).toBe(3);
});
