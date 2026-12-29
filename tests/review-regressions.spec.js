const { test, expect } = require('@playwright/test');
const { withPairView } = require('./helpers');
const nflSummary = require('./fixtures/nfl-live-summary.json');

const espnAPI = /^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//;
const TEAM_A = { id:'5', abbreviation:'CLE', displayName:'Cleveland Cavaliers' };
const TEAM_B = { id:'9', abbreviation:'GS', displayName:'Golden State Warriors' };
const EVENT = '401000001';

function deferred(){
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function nbaSummary(state = 'in'){
  return {
    header: { id:EVENT, season:{ year:2026, type:2 }, competitions:[{
      date:new Date(Date.now() + 2 * 3600e3).toISOString(),
      status:{ displayClock:'5:22', period:2, type:{ state, name:'STATUS_IN_PROGRESS' } },
      competitors:[
        { team:TEAM_A, homeAway:'home', score:'44' },
        { team:TEAM_B, homeAway:'away', score:'40' },
      ],
    }] },
  };
}

test.beforeEach(async ({ page }) => {
  await page.route(espnAPI, route => route.fulfill({ json:{ events:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route(/raw\.githubusercontent\.com\/.*news\.json/, route => route.fulfill({ json:{ items:[], sources:[] } }));
});

test('NHL Pregame refreshes scratches at puck drop and retries an incomplete roster', async ({ page }) => {
  const puckDrop = new Date('2026-12-02T00:30:00Z');
  const sharks = { id:'18', abbreviation:'SJ', displayName:'San Jose Sharks' };
  const devils = { id:'11', abbreviation:'NJ', displayName:'New Jersey Devils' };
  let live = false;
  await page.clock.setFixedTime(new Date(+puckDrop - 60e3));
  await page.route(/\/nhl\/summary\?event=/, route => route.fulfill({ json:{
    header:{ id:EVENT, season:{ year:2027, type:2 }, competitions:[{
      date:puckDrop.toISOString(), status:{ period:live ? 1 : 0, displayClock:'20:00',
        type:{ state:live ? 'in' : 'pre', name:live ? 'STATUS_IN_PROGRESS' : 'STATUS_SCHEDULED' } },
      competitors:[{ team:sharks, homeAway:'away', score:'0' }, { team:devils, homeAway:'home', score:'0' }],
    }] },
  } }));
  const calls = { 18:0, 11:0 };
  await page.route(/\/competitors\/(18|11)\/roster$/, route => {
    const id = route.request().url().split('/').at(-2);
    const attempt = ++calls[id];
    if (id === '11' && attempt === 1) return route.fulfill({ status:503 });
    const entry = id === '18' ? { playerId:'1', displayName:'Dickinson', scratched:attempt >= 2 }
      : { playerId:'2', displayName:'Kolyachonok', scratched:attempt >= 3 };
    return route.fulfill({ json:{ entries:[entry] } });
  });

  await page.goto(`/?view=bayarea#/g/nhl/${EVENT}`);
  const out = page.locator('.panel .box').filter({ has:page.getByRole('heading', { name:/^Out tonight/ }) });
  await expect(out).toContainText('Scratch list unavailable.');
  await expect(out.getByText('Checking for scratches…', { exact:true })).toHaveCount(0);
  await expect(out).not.toContainText('No scratches listed by ESPN.');
  expect(calls).toEqual({ 18:1, 11:1 });

  live = true;
  await page.clock.setFixedTime(puckDrop);
  const refresh = page.getByRole('button', { name:'Refresh now' });
  await refresh.click();
  await expect(page.getByRole('tab', { name:'Pregame' })).toHaveAttribute('aria-selected', 'true');
  await expect(out.locator('.scr .nm')).toHaveText(['Dickinson']);
  await expect(out.getByText('Checking for scratches…', { exact:true })).toHaveCount(0);
  await expect(out).not.toContainText('No scratches listed by ESPN.');
  expect(calls).toEqual({ 18:2, 11:2 });

  await page.clock.setFixedTime(new Date(+puckDrop + 5*60e3));
  await refresh.click();
  await expect(out.locator('.scr .nm')).toHaveText(['Dickinson', 'Kolyachonok']);
  expect(calls).toEqual({ 18:2, 11:3 });
});

test('NHL Pregame adds a goalie from the team roster whom the summary leaves out', async ({ page }) => {
  const team = (id, abbreviation, displayName) => ({ id, abbreviation, displayName });
  await page.clock.setFixedTime(new Date('2026-12-29T20:00:00Z'));
  let injured = true;
  const log = { names:['gameStarted', 'saves', 'shotsAgainst'], events:{ 9:{ gameDate:'2026-12-19T03:00:00Z', atVs:'@', gameResult:'W', opponent:{ abbreviation:'VAN' } } },
    seasonTypes:[{ displayName:'2026-27 Regular Season', categories:[{ events:[{ eventId:'9', stats:['1', '28', '30'] }] }] }] };
  await page.route(/\/athletes\/1\/gamelog/, route => route.fulfill({ json:log }));
  await page.route(/\/nhl\/summary\?event=/, route => route.fulfill({ json:{
    header:{ id:EVENT, season:{ year:2027, type:2 }, competitions:[{ date:'2026-12-30T02:30:00Z',
      status:{ period:0, type:{ state:'pre', name:'STATUS_SCHEDULED' } },
      competitors:[{ team:team('18', 'SJ', 'San Jose Sharks'), homeAway:'away' }, { team:team('3', 'CGY', 'Calgary Flames'), homeAway:'home' }] }] },
    goalies:{ awayTeam:{ athletes:[{ id:'1', displayName:'Yaroslav Askarov', statistics:[{ name:'games', displayValue:'27' }, { name:'wins', displayValue:'10.0' }, { name:'losses', displayValue:'12.0' }] }, { id:'2', displayName:'Alex Nedeljkovic', statistics:[] }] },
      homeTeam:{ athletes:[{ id:'4', displayName:'Dustin Wolf', statistics:[] }] } },
  } }));
  const goalie = (id, displayName, injuries = []) => ({ id, displayName, position:{ abbreviation:'G' }, injuries });
  await page.route(/\/nhl\/teams\/18\/roster$/, route => route.fulfill({ json:{ athletes:[{ position:'Goalies', items:[
    goalie('1', 'Yaroslav Askarov', injured ? [{ status:'Injured Reserve' }] : []), goalie('3', 'Eric Comrie'), goalie('2', 'Alex Nedeljkovic')] }] } }));
  await page.route(/\/nhl\/teams\/3\/roster$/, route => route.fulfill({ status:503 }));
  await page.route(/\/athletes\/3\/statistics\/0$/, route => route.fulfill({ json:{ splits:{ categories:[{ stats:[
    { name:'games', value:4 }, { name:'wins', value:3 }, { name:'losses', value:1 }, { name:'savePct', value:0.91 }, { name:'avgGoalsAgainst', value:2.5 }] }] } } }));
  await page.goto(`/?view=bayarea#/g/nhl/${EVENT}`);
  const box = page.locator('.panel .box').filter({ has:page.getByRole('heading', { name:'Goalies', exact:true }) });
  await expect(box).toContainText('4 GP · 3-1-0 · .910 SV% · 2.50 GAA · 0 SO');
  // the Flames' roster didn't load: ESPN's list stays
  expect((await box.locator('.nm').allTextContents()).sort()).toEqual(['Alex Nedeljkovic', 'Dustin Wolf', 'Eric Comrie']);
  // cleared while the page is open: back on the card, with the last start the first load skipped
  injured = false;
  await page.clock.setFixedTime(new Date('2026-12-29T20:06:00Z'));
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(box.locator('li', { hasText:'Yaroslav Askarov' })).toContainText('27 GP · 10-12-0');
  await expect(box.locator('li', { hasText:'Yaroslav Askarov' })).toContainText(/Last start Dec 1[89] @ VAN \(W, 28\/30 saves\)/);
});

for (const [league, first, second] of [['nba', 'Q1', 'Q2'], ['wnba', 'Q1', 'Q2'], ['nhl', '1st', '2nd']]) {
  test(`${league} play-by-play only offers filters for valid period numbers`, async ({ page }) => {
    const summary = nbaSummary();
    summary.plays = [
      { id:'1', period:{ number:1 }, clock:{ displayValue:'0:00' }, awayScore:0, homeScore:0, text:'Opening shot' },
      { id:'2', period:{ number:'2' }, homeScore:2, text:'Second-period shot' },
      { id:'3', period:{ number:'unknown' }, clock:{ displayValue:'5:37' }, text:'Play with unknown period' },
      { id:'4', period:{ number:-1 }, text:'Play with invalid period' },
    ];
    await page.route(/\/summary\?event=/, route => route.fulfill({ json:summary }));
    await page.goto(`/#/g/${league}/${EVENT}`);
    await page.getByRole('tab', { name:'Play-by-Play' }).click();
    await expect(page.locator('[data-period]')).toHaveText(['All', first, second]);
    await expect(page.getByText('Play with unknown period')).toBeVisible();
    if (league === 'nhl') {
      const plays = page.locator('.panel .plays li');
      await expect(plays.filter({ hasText:'Play with unknown period' }).locator('.clk')).toHaveText('5:37');
      await expect(plays.filter({ hasText:'Play with invalid period' }).locator('.clk')).toBeEmpty();
      await expect(plays.filter({ hasText:'Opening shot' }).locator('.scr')).toHaveText('0–0');
      const partial = plays.filter({ hasText:'Second-period shot' });
      await expect(partial.locator('.clk')).toHaveText('2nd');
      await expect(partial.locator('.scr')).toBeEmpty();
    }
    await page.getByRole('button', { name:first, exact:true }).click();
    await expect(page.locator('.panel .plays .txt')).toHaveText(['Opening shot']);
    await page.getByRole('button', { name:second, exact:true }).click();
    await expect(page.locator('.panel .plays .txt')).toHaveText(['Second-period shot']);
  });
}

test('a game error arriving after navigation cannot redraw or restart polling', async ({ page }) => {
  await page.clock.install();
  const received = deferred(), release = deferred();
  let requests = 0;
  await page.route(/\/summary\?event=/, async route => {
    requests++;
    received.resolve();
    await release.promise;
    await route.fulfill({ status:503 });
  });
  await page.goto(`/#/g/nba/${EVENT}`);
  await received.promise;
  await page.locator('#app .back').click();
  await expect(page.locator('.quick')).toBeVisible();
  const response = page.waitForResponse(/\/summary\?event=/);
  release.resolve();
  await response;
  await page.clock.runFor(21_000);
  await expect(page.locator('.quick')).toBeVisible();
  expect(requests).toBe(1);
});

test('team data from the previous route cannot replace the current team or tab', async ({ page }) => {
  const received = deferred(), release = deferred();
  let requests = 0;
  await page.route(/\/nba\/standings\?/, route => route.fulfill({ json:{ children:[] } }));
  await page.route(/\/nba\/teams\/(5|9)\/schedule\?/, async route => {
    if (route.request().url().includes('/teams/5/')) {
      requests++;
      received.resolve();
      await release.promise;
      return route.fulfill({ json:{ team:TEAM_A, events:[] } });
    }
    return route.fulfill({ json:{ team:TEAM_B, events:[] } });
  });
  await page.goto('/#/t/nba/5/schedule');
  await received.promise;
  await page.evaluate(() => { location.hash = '#/t/nba/9/standings'; });
  await expect(page.locator('.team-hero')).toContainText(TEAM_B.displayName);
  const response = page.waitForResponse(/\/teams\/5\/schedule\?/);
  release.resolve();
  await (await response).finished();
  // A refresh exposes any old team metadata left in the current view state.
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('.team-hero')).toContainText(TEAM_B.displayName);
  await expect(page.getByRole('tab', { name:'Standings' })).toHaveAttribute('aria-selected', 'true');
  expect(requests).toBe(1);
});

test('home fetches standings for final-only leagues and keeps each card in its season', async ({ page }) => {
  const now = new Date('2026-11-29T22:00:00Z');
  await page.clock.install({ time:now });
  const event = (id, hoursAgo, year) => {
    const date = new Date(now - hoursAgo * 3600e3).toISOString();
    return { id, date, season:{ year, type:2 }, competitions:[{
      date, status:{ type:{ state:'post', completed:true, shortDetail:'Final' } },
      competitors:[{ team:TEAM_A, homeAway:'home', score:'100', winner:true,
        records:[{ type:'total', summary:id === '102' ? '10-8' : '11-8' }] }, { team:TEAM_B, homeAway:'away', score:'97',
        records:[{ type:'total', summary:id === '102' ? '10-8' : '10-9' }] }],
    }] };
  };
  await page.route(/\/nba\/teams\/cle\/schedule\?seasontype=2$/, r => r.fulfill({ json:{ team:TEAM_A, events:[
    event('101', 1, 2027), event('102', 25, 2027), event('103', 26, 2026), event('104', 72, 2025),
  ] } }));
  const requests = [];
  await page.route(/\/nba\/standings\?/, r => {
    const requested = new URL(r.request().url()).searchParams.get('season');
    const year = Number(requested || 2027);
    requests.push(requested ? year : 'default');
    const entries = [TEAM_A, TEAM_B].map((team, i) => ({ team, stats:[
      { name:'wins', value:11 - i }, { name:'losses', value:8 + i },
      { name:'streak', displayValue:i ? 'L3' : year === 2027 ? 'W2' : 'W1' },
    ] }));
    return r.fulfill({ json:{ season:{ year }, children:[{ name:'Central', standings:{ entries } }] } });
  });
  await page.goto('/#/');
  const card = id => page.locator(`.card[href="#/g/nba/${id}"]`);
  await expect(card(101).locator('.tsub')).toHaveText(['2nd in Central · Lost 3 straight', '1st in Central · Won 2 straight']);
  await expect(card(102).locator('.tsub')).toHaveText(['2nd in Central', '1st in Central']);
  await expect(card(103).locator('.tsub')).toHaveText(['2nd in Central · Lost 3 straight', '1st in Central · Won last game']);
  await expect(card(101).locator('.win .rec')).toHaveText('11-8');
  await expect(card(104)).toHaveCount(0);
  expect(requests.sort()).toEqual([2026, 2027]);
  await page.evaluate(() => { location.hash = '#/t/nba/5/standings'; });
  await expect(page.locator('.stand tr.me')).toBeVisible();
  expect(requests).toEqual([2026, 2027, 'default']);
});

test('MLS cards derive streaks from completed matches and reuse the tracked schedule', async ({ page }) => {
  const now = new Date('2026-11-29T22:00:00Z');
  await page.clock.install({ time:now });
  const team = id => ({ id, abbreviation:'T' + id });
  const event = (id, hoursAgo, status, score, winner = null) => ({
    id, date:new Date(now - hoursAgo * 3600e3).toISOString(), season:{ year:2026, type:13842 },
    competitions:[{ status:{ type:status }, competitors:['191', '301'].map((id, i) => ({
      team:team(id), homeAway:i ? 'home' : 'away', score:String(score[i]), winner:id === winner,
    })) }],
  });
  const final = { state:'post', completed:true, name:'STATUS_FULL_TIME' };
  const current = event('203', 1, final, [1, 1], '191'); // decided on penalties
  const schedule = { season:{ year:2026 }, events:[
    event('201', 9*24, final, [0, 1]), event('202', 7*24, final, [1, 0]), current, current,
    event('204', -1, { state:'pre', completed:false }, [0, 0]),
  ] };
  let requests = 0;
  await page.route(/\/soccer\/usa\.1\/teams\/301\/schedule\?season=2026$/, r => {
    requests++;
    return r.fulfill({ json:schedule });
  });
  await page.goto('/#/');
  const output = await page.evaluate(({ current, schedule }) => {
    const tracked = { league:'usa.1', key:'quakes', color:'blue' };
    teamSchedules.set(API + '/soccer/usa.1/teams/191/schedule', { at:Date.now(), value:schedule });
    return (async () => {
      const games = [norm(current, tracked)];
      const first = await fillCardStandings(games), second = await fillCardStandings(games);
      const el = document.createElement('div');
      const streaks = g => {
        el.innerHTML = card(g);
        return [...el.querySelectorAll('.tsub')].map(e => e.textContent);
      };
      return { first, second, streaks:streaks(games[0]), prior:streaks(norm(schedule.events[0], tracked)) };
    })();
  }, { current, schedule });
  expect(output).toEqual({ first:true, second:false, streaks:['Won 2 straight', 'Lost 2 straight'], prior:['Lost last game', 'Won last game'] });
  expect(requests).toBe(1);
});

test('Home renders other leagues while a schedule request is hung', async ({ page }) => {
  await page.clock.install();
  const received = deferred(), release = deferred();
  let newsRequests = 0;
  await page.route(/raw\.githubusercontent\.com\/.*news\.json/, route => {
    newsRequests++;
    return route.fulfill({ status:503 });
  });
  const game = nbaSummary('in').header;
  game.date = new Date().toISOString();
  game.competitions[0].competitors[0].team = { id:'5', abbreviation:'CLE', displayName:'Cleveland Browns' };
  await page.route(/\/nfl\/scoreboard$/, route => route.fulfill({ json:{ events:[game] } }));
  await page.route(/\/nba\/teams\/cle\/schedule\?seasontype=2$/, async route => {
    received.resolve();
    await release.promise;
    await route.abort();
  });
  try {
    await page.goto('/#/');
    await received.promise;
    const card = page.locator('.card[href="#/g/nfl/401000001"]');
    await expect(card).toBeVisible({ timeout:3000 });
    const loading = page.getByText('Loading scores and schedules…');
    await expect(loading).toBeVisible();
    await page.clock.runFor(15_100);
    await expect(loading).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(page.locator('.err')).toHaveCount(0);
    await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
    expect(newsRequests).toBe(1);
  } finally {
    release.resolve();
  }
});

test('live summaries render and poll while the secondary scoreboard is stalled', async ({ page }) => {
  await page.clock.install();
  const received = deferred(), release = deferred();
  const id = String(nflSummary.header.id);
  let polls = 0;
  await page.route(/\/football\/nfl\/scoreboard$/, async route => {
    received.resolve();
    await release.promise;
    await route.abort();
  });
  await page.route(/\/summary\?event=/, route => {
    const summary = structuredClone(nflSummary);
    const home = summary.header.competitions[0].competitors.find(c => c.homeAway === 'home');
    home.score = ++polls === 1 ? '21' : '28';
    return route.fulfill({ json:summary });
  });
  try {
    await page.goto(`/#/g/nfl/${id}`);
    await received.promise;
    await expect(page.locator('.hero-grid')).toContainText('21', { timeout:2000 });
    await page.clock.runFor(5100);
    await expect(page.locator('.hero-grid')).toContainText('28', { timeout:2000 });
    expect(polls).toBe(2);
  } finally {
    release.resolve();
  }
});

for (const [league, period, status, label, breakSeconds, endPlay] of [
  ['nfl', 2, 'STATUS_HALFTIME', 'Halftime', 13*60, 'End of Half'],
  ['college-football', 2, 'STATUS_HALFTIME', 'Halftime', 20*60, 'End of Half'],
  ['nhl', 1, 'STATUS_END_PERIOD', '1st Intermission', 18*60, 'Period End'],
]) {
  test(`${league} polls less during a long break and speeds up before play resumes`, async ({ page }) => {
    const now = new Date('2026-11-29T22:00:00Z'), pausedAt = new Date(+now + 1000);
    await page.clock.install({ time:now });
    await page.clock.pauseAt(pausedAt);
    const summary = nbaSummary();
    const competition = summary.header.competitions[0];
    competition.status = { period, displayClock:'0:00',
      type:{ state:'in', name:status, shortDetail:status === 'STATUS_HALFTIME' ? 'Halftime' : 'End of 1st' } };
    const plays = [{ id:'end', period:{ number:period }, type:{ text:endPlay },
      wallclock:new Date(+pausedAt - (breakSeconds - 91)*1000).toISOString() }];
    const football = league !== 'nhl';
    if (football) summary.drives = { previous:[{ plays }] };
    else summary.plays = plays;
    let summaries = 0, scoreboards = 0;
    await page.route(/\/summary\?event=/, route => {
      summaries++;
      return route.fulfill({ json:summary });
    });
    await page.route(/\/(?:nfl|college-football)\/scoreboard(?:\?|$)/, route => {
      scoreboards++;
      return route.fulfill({ json:{ events:[{ id:EVENT, competitions:[{ status:competition.status, situation:{ possession:'5' } }] }] } });
    });
    const calls = () => [summaries, scoreboards];
    const count = n => [n, football ? n : 0];
    const expectPoll = async (n, elapsedMs) => {
      await expect.poll(calls).toEqual(count(n));
      await expect.poll(() => page.evaluate(() => +page.fetchedAt)).toBe(+pausedAt + elapsedMs);
    };
    await page.goto(`/#/g/${league}/${EVENT}`);
    await expect(page.locator('.hmid .st')).toHaveText(label);
    await expectPoll(1, 0);
    await page.clock.runFor(6000);
    expect(calls()).toEqual(count(1));

    await page.getByRole('button', { name:'Refresh now' }).click();
    await expectPoll(2, 6000);
    await page.clock.runFor(14e3);
    expect(calls()).toEqual(count(2));
    await page.clock.runFor(1000);
    await expectPoll(3, 21e3);
    await page.clock.runFor(9000);
    expect(calls()).toEqual(count(3));
    await page.clock.runFor(1000); // enter the final minute without waiting a full 15 seconds
    await expectPoll(4, 31e3);

    competition.status = { period:period + 1, displayClock:'10:00',
      type:{ state:'in', name:'STATUS_IN_PROGRESS', shortDetail:'10:00 - 3rd' } };
    await page.clock.runFor(5000);
    await expect(page.locator('#breakclock')).toHaveCount(0);
    await expectPoll(5, 36e3);
    await page.clock.runFor(5000);
    await expectPoll(6, 41e3);
  });
}

test('Gamecast keeps five-second polling when the break has no timestamp or is short', async ({ page }) => {
  const now = new Date('2026-11-29T22:00:00Z');
  await page.clock.install({ time:now });
  await page.clock.pauseAt(new Date(+now + 1000));
  const summary = nbaSummary();
  const competition = summary.header.competitions[0];
  competition.competitors.forEach(team => { team.score = '2'; });
  competition.status = { period:1, displayClock:'0:00',
    type:{ state:'in', name:'STATUS_END_PERIOD', shortDetail:'End of 1st' } };
  summary.plays = [{ id:'end', period:{ number:1 }, type:{ text:'Period End' } }];
  let summaries = 0;
  await page.route(/\/summary\?event=/, route => {
    summaries++;
    return route.fulfill({ json:summary });
  });
  await page.goto(`/#/g/nhl/${EVENT}`);
  await expect(page.locator('.hmid .st')).toHaveText('1st Intermission');

  competition.status = { period:3, displayClock:'0:00',
    type:{ state:'in', name:'STATUS_END_PERIOD', shortDetail:'End of 3rd' } };
  summary.plays.push({ id:'end-regulation', period:{ number:3 }, type:{ text:'Period End' }, wallclock:now.toISOString() });
  await page.clock.runFor(5000);
  await expect(page.locator('.hmid .st')).toHaveText('End of Regulation');
  expect(summaries).toBe(2);
  await page.clock.runFor(5000);
  await expect.poll(() => summaries).toBe(3);
});

test('a refresh shares the pending summary and Gamecast keeps its last usable situation briefly', async ({ page }) => {
  await page.clock.install();
  const requested = deferred(), release = deferred();
  const id = String(nflSummary.header.id);
  const { competitors, status } = nflSummary.header.competitions[0];
  let summaries = 0, boards = 0, outage = false, summaryScore;
  await page.route(/\/summary\?event=/, async route => {
    if (++summaries === 1) {
      requested.resolve();
      await release.promise;
    }
    const summary = structuredClone(nflSummary);
    if (summaryScore) summary.header.competitions[0].competitors.find(c => c.homeAway === 'home').score = summaryScore;
    await route.fulfill({ json:summary });
  });
  await page.route(/\/football\/nfl\/scoreboard$/, route => {
    boards++;
    return outage ? route.fulfill({ status:503 }) : route.fulfill({ json:{ events:[{
      id, competitions:[{ status, competitors, situation:{ possession:'8', downDistanceText:'2nd & 8 at DET 34' } }],
    }] } });
  });
  try {
    await page.goto(`/#/g/nfl/${id}`);
    await requested.promise;
    await page.getByRole('button', { name:'Refresh now' }).click();
    release.resolve();
    await expect.poll(() => page.evaluate(() => page.sit?.downDistanceText)).toBe('2nd & 8 at DET 34');
    expect(summaries).toBe(1);

    outage = true;
    await page.clock.runFor(5100);
    // one missed scoreboard is routine: no note yet, and the last situation stays
    await expect.poll(() => page.evaluate(() => page.sitDelayed)).toBe(true);
    await expect(page.locator('#livebar')).not.toContainText('situation delayed');
    expect(await page.evaluate(() => page.sit?.possession)).toBe('8');
    expect(boards).toBe(2);
    await page.clock.runFor(10_100);
    await expect(page.locator('#livebar')).toContainText('situation delayed');
    await page.clock.fastForward(30_100);
    await expect.poll(() => page.evaluate(() => page.sit)).toBeNull();
    await expect(page.locator('#livebar')).not.toContainText('situation delayed');

    outage = false;
    await page.clock.runFor(5100);
    await expect.poll(() => page.evaluate(() => page.sit?.possession)).toBe('8');

    // A scoreboard with the previous score can still answer after the new summary.
    summaryScore = '42';
    await page.clock.runFor(5100);
    await expect(page.locator('.hero-grid')).toContainText(summaryScore);
    await expect.poll(() => page.evaluate(() => !page.situationPending && page.sitDelayed)).toBe(true);
    expect(await page.evaluate(() => page.sit)).toBeNull();
  } finally {
    release.resolve();
  }
});

test('live redraws include corrected player stats and existing plays at the same clock', async ({ page }) => {
  const summary = nbaSummary();
  const group = {
    labels:['PTS'], totals:['12'],
    athletes:[
      { athlete:{ id:'1', shortName:'First Player' }, starter:true, stats:['4'] },
      { athlete:{ id:'2', shortName:'Second Player' }, starter:true, stats:['8'] },
    ],
  };
  summary.boxscore = { players:[{ team:TEAM_A, statistics:[group] }] };
  summary.plays = [{ id:'1', period:{ number:2 }, text:'Original play' }];
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:summary }));
  await page.goto(`/#/g/nba/${EVENT}`);
  await page.getByRole('tab', { name:'Box Score' }).click();
  const row = page.getByRole('row', { name:'First Player 4', exact:true });
  await expect(row).toBeVisible();
  group.athletes[0].stats = ['5'];
  group.athletes[1].stats = ['7'];
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.getByRole('row', { name:'First Player 5', exact:true })).toBeVisible();
  await page.getByRole('tab', { name:'Play-by-Play' }).click();
  await expect(page.getByText('Original play', { exact:true })).toBeVisible();
  summary.plays[0].text = 'Corrected play';
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.getByText('Corrected play', { exact:true })).toBeVisible();
});

test('Local bias filters Gamecast and Summary insights before ranking them', async ({ page }) => {
  const summary = nbaSummary();
  const players = [TEAM_A, TEAM_B].map((team, i) => ({ team, statistics:[{ keys:['points', 'rebounds', 'assists'],
    athletes:[{ athlete:{ id:String(70 + i), displayName:i === 0 ? 'Local Player' : 'Visiting Player' }, stats:['18', '12', '11'] }] }] }));
  const teams = [TEAM_A, TEAM_B].map((team, i) => ({ team, statistics:[
    { name:'threePointFieldGoalsMade-threePointFieldGoalsAttempted', displayValue:i === 0 ? '2-24' : '5-24' },
  ] }));
  summary.boxscore = { players, teams };
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:summary }));
  await page.goto('/#/g/nba/' + EVENT);
  const insights = page.locator('.panel .box').filter({ has:page.getByRole('heading', { name:/^In-game insights/ }) }).locator('li');
  const bias = page.locator('#bias');
  const localHighlight = 'Local Player (CLE) has a triple-double.';
  const opponentStruggle = 'GS is 5 for 24 from three.';
  const neutral = [localHighlight, 'Visiting Player (GS) has a triple-double.', 'CLE is 2 for 24 from three.'];
  await expect(insights).toHaveText([localHighlight, opponentStruggle]);
  await page.getByLabel('Settings', { exact:true }).click();
  await bias.click();
  await expect(insights).toHaveText(neutral);

  summary.header.competitions[0].status.type = { state:'post', name:'STATUS_FINAL', completed:true, shortDetail:'Final' };
  await page.getByRole('button', { name:'Refresh now' }).click();
  await page.getByRole('tab', { name:'Summary', exact:true }).click();
  await expect(insights).toHaveText(neutral);
  await page.getByLabel('Settings', { exact:true }).click();
  await bias.click();
  await expect(insights).toHaveText([localHighlight, opponentStruggle]);

  // Both Chicago baseball teams are local. A matchup between them keeps the full insights.
  await page.goto('/?view=chicago#/');
  const crosstown = await page.evaluate(() => insightsBox(
    { league:'mlb', home:{ team:{ id:4 } }, away:{ team:{ id:'16' } } },
    [{ who:'cubs', teamId:16, positive:true, score:3, text:'Cubs highlight' },
      { who:'sox', teamId:4, positive:false, score:2, text:'White Sox struggle' }],
  ));
  expect(crosstown).toContain('Cubs highlight');
  expect(crosstown).toContain('White Sox struggle');
});

test('Local bias keeps the right insights in football, baseball, soccer, and hockey', async ({ page }) => {
  await page.goto('/?view=bayarea#/');
  const items = await page.evaluate(() => {
    const makeGame = (league, localId, opponentId, abbr, boxscore, plays = []) => {
      const home = { team:{ id:localId, abbreviation:abbr }, score:'2' };
      const away = { team:{ id:opponentId, abbreviation:'OPP' }, score:'1' };
      return { league, state:'in', home, away, s:{ boxscore, plays }, byId:id => [home, away].find(c => c.team.id === String(id)) };
    };
    const athlete = (id, displayName, stats) => ({ athlete:{ id, displayName }, stats });
    const playerTeam = (id, abbreviation, statistics) => ({ team:{ id, abbreviation }, statistics });
    const list = html => {
      const node = document.createElement('div');
      node.innerHTML = html;
      return [...node.querySelectorAll('li')].map(li => li.textContent);
    };
    const football = (id, abbr, side) => playerTeam(id, abbr, ['passing', 'interceptions'].map((name, i) =>
      ({ name, keys:['interceptions'], athletes:[athlete(side + i, `${side} ${i ? 'Defender' : 'Quarterback'}`, ['2'])] })));
    const fbi = { logs:Object.fromEntries(['Local0', 'Local1', 'Opponent0', 'Opponent1'].map(id => [id, [{ st:{ interceptions:0 } }]])) };
    const nfl = list(fbInsights({ ...makeGame('nfl', '25', '3', 'SF', {
      players:[football(25, 'SF', 'Local'), football('3', 'OPP', 'Opponent')],
    }), fbi }));
    const hitter = (id, abbr, name) => playerTeam(id, abbr, [
      { type:'batting', keys:['homeRuns'], athletes:[athlete(id, name, ['2'])] },
    ]);
    const mlb = list(baseInsights(makeGame('mlb', '26', '11', 'SF', {
      players:[hitter('26', 'SF', 'Local Hitter'), hitter('11', 'OPP', 'Opponent Hitter')],
    })));
    let goalId = 0;
    const goals = (id, name) => [1, 2].map(n => ({ id:`g${++goalId}`, type:{ text:'Goal' }, scoringPlay:true, team:id == null ? undefined : { id },
      text:`Goal! Earthquakes ${n}, Visitors 0. ${name} (Team) right footed shot.` }));
    const mlsGame = makeGame('usa.1', '191', '5', 'SJ', {});
    mlsGame.s.keyEvents = [...goals(191, 'Local Scorer'), ...goals('5', 'Opponent Scorer'), ...goals(null, 'Unknown Scorer')];
    const mls = list(soccerInsights(mlsGame));
    const goalie = (id, name, saves) => athlete(id, name, ['20', saves]);
    const nhlGame = makeGame('nhl', '18', '21', 'SJ', {
      players:[
        playerTeam('18', 'SJ', [{ name:'goalies', keys:['shotsAgainst', 'saves'], athletes:[goalie('g1', 'Local Goalie', '17'), goalie('g3', 'No Season Data', '20')] }]),
        playerTeam('21', 'OPP', [{ name:'goalies', keys:['shotsAgainst', 'saves'], athletes:[goalie('g2', 'Opponent Goalie', '16')] }]),
      ],
    }, [{ period:{ number:1 }, clock:{ displayValue:'15:00' }, type:{ text:'Stoppage' } }]);
    nhlGame.nx = { players:{
      18:{ goalkeeping:[{ id:'g1', vals:{ savePct:{ displayValue:'.920' } } }] },
      21:{ goalkeeping:[{ id:'g2', vals:{ savePct:{ displayValue:'91.0%' } } }] },
    } };
    const nhl = list(nhlInsights(nhlGame));
    return { nfl, mlb, mls, nhl };
  });
  expect(items.nfl).toEqual([
    'Local Defender (SF) has 2 interceptions in this game, after none in his previous 1 game.',
    'Opponent Quarterback (OPP) has 2 interceptions in this game, after none in his previous 1 game.',
  ]);
  expect(items.mlb).toEqual(['Local Hitter (SF) has 2 home runs.']);
  expect(items.mls).toEqual(['Local Scorer has scored twice.']);
  expect(items.nhl).toEqual(['Opponent Goalie (OPP) has stopped 16 of 20, .800 tonight vs 91.0% this season.']);
});

test('football insights retry failed game logs without duplicating pending or successful requests', async ({ page }) => {
  const summary = structuredClone(nflSummary);
  const home = summary.header.competitions[0].competitors.find(c => c.homeAway === 'home');
  summary.boxscore = { players:[{ team:home.team, statistics:[{
    name:'passing', keys:['interceptions'], athletes:[
      { athlete:{ id:'99', displayName:'First Quarterback' }, stats:['2'] },
      { athlete:{ id:'100', displayName:'Second Quarterback' }, stats:['2'] },
    ],
  }] }] };
  const log = {
    names:['interceptions'],
    events:{ prior:{ gameDate:'2026-11-01T00:00:00Z' } },
    seasonTypes:[{ categories:[{ events:[{ eventId:'prior', stats:['0'] }] }] }],
  };
  let polls = 0, failedRequests = 0, pendingRequests = 0;
  const pending = deferred(), release = deferred();
  await page.route(/\/summary\?event=/, route => {
    home.score = String(20 + ++polls);
    return route.fulfill({ json:summary });
  });
  await page.route(/\/athletes\/99\/gamelog(?:\?|$)/, route =>
    ++failedRequests === 1 ? route.fulfill({ status:503, headers:{ 'access-control-allow-origin':'*' }, json:{ error:'Unavailable' } }) :
      route.fulfill({ json:log }));
  await page.route(/\/athletes\/100\/gamelog(?:\?|$)/, async route => {
    pendingRequests++;
    pending.resolve();
    await release.promise;
    await route.fulfill({ json:log });
  });
  try {
    const failure = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/athletes/99/gamelog') && r.status() === 503);
    await page.goto('/#/g/nfl/' + summary.header.id);
    await pending.promise;
    await failure;
    const refresh = page.getByRole('button', { name:'Refresh now' });
    await refresh.click();
    await expect(page.getByText(/First Quarterback .* has 2 interceptions in this game/)).toBeVisible({ timeout:4000 });
    expect(pendingRequests).toBe(1);
    release.resolve();
    await expect(page.getByText(/Second Quarterback .* has 2 interceptions in this game/)).toBeVisible();

    await refresh.click();
    await expect(page.locator('.hero-grid')).toContainText('23');
    expect(failedRequests).toBe(2);
    expect(pendingRequests).toBe(1);
  } finally {
    release.resolve();
  }
});

test('player log requests are shared by season and filtered separately for each game', async ({ page }) => {
  const years = [];
  await page.route(/\/athletes\/99\/gamelog\?/, route => {
    const season = Number(new URL(route.request().url()).searchParams.get('season'));
    years.push(season);
    return route.fulfill({ json:{
      names:['goals'], events:{ early:{ gameDate:`${season}-01-01` }, late:{ gameDate:`${season}-03-01` } },
      seasonTypes:[{ categories:[{ events:[{ eventId:'early', stats:['1'] }, { eventId:'late', stats:['2'] }] }] }],
    } });
  });
  await page.goto('/#/');
  const games = await page.evaluate(async () => {
    const log = (year, month) => playerGameLog({
      league:'nhl', s:{ header:{ season:{ year } } }, comp:{ date:`${year}-${month}-01` },
    }, '99').then(plays => plays.map(p => p.id));
    return Promise.all([log(2025, '02'), log(2025, '04'), log(2026, '02')]);
  });
  expect(games).toEqual([['early'], ['late', 'early'], ['early']]);
  expect(years.sort()).toEqual([2025, 2026]);
});

test('a player with no games this season gets an empty log, kept instead of re-requested', async ({ page }) => {
  let requests = 0;
  await page.route(/\/athletes\/77\/gamelog\?/, route => { requests++; return route.fulfill({ json:{ filters:[] } }); });
  await page.goto('/#/');
  const r = await page.evaluate(async () => {
    const g = { league:'nba', s:{ header:{ season:{ year:2026 } } }, comp:{ date:'2026-11-29T00:00:00Z' } };
    return [await playerGameLog(g, '77'), await playerGameLog(g, '77')];
  });
  expect(r).toEqual([[], []]);
  expect(requests).toBe(1);
});

test('a successful HTTP response with a game-log error can retry and recover', async ({ page }) => {
  let requests = 0;
  await page.route(/\/athletes\/77\/gamelog\?/, route => route.fulfill({ json:++requests === 1
    ? { filters:[], message:'ESPN temporarily unavailable' }
    : { names:['points'], events:{ first:{ gameDate:'2026-11-01T00:00:00Z' } },
      seasonTypes:[{ categories:[{ events:[{ eventId:'first', stats:['12'] }] }] }] } }));
  await page.goto('/#/');
  const result = await page.evaluate(async () => {
    const g = { league:'nba', s:{ header:{ season:{ year:2027 } } }, comp:{ date:'2026-11-29T00:00:00Z' } };
    const load = () => playerGameLog(g, '77').then(plays => plays.map(p => p.id));
    const first = await load().catch(e => e.message);
    return [first, await load(), await load()];
  });
  expect(result).toEqual(['Player game log unavailable', ['first'], ['first']]);
  expect(requests).toBe(2);
});

test('Gamecast updates possession after a same-score turnover while keeping the NFL timeout counts', async ({ page }) => {
  const id = String(nflSummary.header.id);
  const { competitors, status } = nflSummary.header.competitions[0];
  const summary = structuredClone(nflSummary);
  const drive = summary.drives.current;
  const last = drive.plays.at(-1);
  const pending = deferred(), release = deferred();
  let boards = 0, possession = '8', downDistanceText = '1st & 10 at DET 40';
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:summary }));
  await page.route(/\/football\/nfl\/scoreboard$/, async route => {
    if (++boards === 2) {
      pending.resolve();
      await release.promise;
    }
    return route.fulfill({ json:{ events:[{ id, competitions:[{ status, competitors,
      situation:{ possession, downDistanceText, homeTimeouts:2, awayTimeouts:3 } }] }] } });
  });
  try {
    await page.goto(`/#/g/nfl/${id}`);
    const field = page.locator('.fbposs .fbword');
    await expect(field).toHaveText('1st & 10 at DET 40');
    const turnover = { ...last, id:'turnover', type:{ text:'Fumble Recovery (Opponent)' }, text:'Detroit fumbles. Chicago recovers.',
      end:{ ...last.end, team:{ id:'3' }, yardsToEndzone:55, downDistanceText:'1st & 10 at CHI 45' } };
    drive.plays.push(turnover);
    summary.drives.previous.find(d => d.id === drive.id)?.plays.push(turnover);
    await page.getByRole('button', { name:'Refresh now' }).click();
    await pending.promise;
    await expect(field).toHaveText('1st & 10 at CHI 45', { timeout:2000 });
    const possessionTeam = page.locator('.hero-grid .hteam').filter({ has:page.locator('.pball') });
    await expect(possessionTeam).toHaveCount(1);
    await expect(possessionTeam).toContainText('Bears');
    await expect(page.getByText('Timeouts: CHI 3 · DET 2')).toBeVisible();
    // the scoreboard is a refresh behind the new play: routine, so the live bar doesn't call it delayed
    await expect(page.locator('#livebar')).not.toContainText('situation delayed');
    release.resolve();
    await expect.poll(() => page.evaluate(() => !page.situationPending)).toBe(true);
    await expect(field).toHaveText('1st & 10 at CHI 45');

    possession = '3';
    downDistanceText = '2nd & 5 at CHI 50';
    await page.getByRole('button', { name:'Refresh now' }).click();
    await expect(field).toHaveText(downDistanceText);
  } finally {
    release.resolve();
  }
});

test('preview refresh retries unavailable player stats and keeps successful responses', async ({ page }) => {
  const summary = nbaSummary('pre');
  const athlete = { id:'99', displayName:'Injured Player' };
  summary.injuries = [
    { team:TEAM_A, injuries:[{ athlete, status:'Out' }] },
    { team:TEAM_B, injuries:[{ athlete:{ id:'100', displayName:'Another Player' }, status:'Out' }] },
  ];
  summary.leaders = [{ team:TEAM_B, leaders:[{ name:'pointsPerGame', leaders:[{ athlete:{ id:'55' } }] }] }];
  const rankRequested = deferred(), releaseRank = deferred();
  await page.route(/\/athletes\/55\/statistics$/, async route => {
    rankRequested.resolve();
    await releaseRank.promise;
    await route.fulfill({ json:{} });
  });
  let cavsRequests = 0, warriorsRequests = 0;
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:summary }));
  await page.route(/\/nba\/teams\/(5|9)\/athletes\/statistics\?/, route => {
    if (route.request().url().includes('/teams/9/')) {
      warriorsRequests++;
      return route.fulfill({ json:{ results:[] } });
    }
    if (++cavsRequests === 1) return route.fulfill({ status:503 });
    return route.fulfill({ json:{ results:[{ name:'game', leaders:[{ athlete,
      statistics:[{ stats:[{ name:'avgPoints', value:22, displayValue:'22.0' }] }],
    }] }] } });
  });
  try {
    await page.goto(`/#/g/nba/${EVENT}`);
    await rankRequested.promise;
    const injured = page.locator('.panel li').filter({ hasText:'Injured Player' });
    const other = page.locator('.panel li').filter({ hasText:'Another Player' });
    await expect(injured).toContainText('Season stats unavailable');
    await expect(other).toContainText('No stats this season');
    await page.getByRole('button', { name:'Refresh now' }).click();
    await expect(injured).toContainText('22.0 PTS', { timeout:2000 });
    await expect(other).toContainText('No stats this season');
    expect(cavsRequests).toBe(2);
    expect(warriorsRequests).toBe(1);
  } finally {
    releaseRank.resolve();
  }
});

test('postseason leader ranks fall back for missing records and missing categories', async ({ page }) => {
  const summary = nbaSummary('pre');
  summary.header.season.type = 3;
  const leader = (name, displayName, id) => ({ name, displayName,
    leaders:[{ athlete:{ id, displayName:`Player ${id}` }, displayValue:'10' }] });
  summary.leaders = [
    { team:TEAM_A, leaders:[leader('pointsPerGame', 'Points', '55'), leader('assistsPerGame', 'Assists', '55')] },
    { team:TEAM_B, leaders:[leader('pointsPerGame', 'Points', '56')] },
  ];
  const requested = [];
  let regularSeasonAttempts = 0;
  const stats = ranks => ({ splits:{ categories:[{ stats:Object.entries(ranks).map(([name, rankDisplayValue]) => ({ name, rankDisplayValue })) }] } });
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:summary }));
  await page.route(/\/types\/[23]\/athletes\/5[56]\/statistics$/, route => {
    const [, type, id] = route.request().url().match(/\/types\/(\d)\/athletes\/(\d+)\/statistics$/);
    requested.push(`${type}/${id}`);
    if (type === '3' && id === '56') return route.fulfill({ status:404 });
    if (type === '3') return route.fulfill({ json:stats({ avgPoints:'1st' }) });
    if (id === '55' && ++regularSeasonAttempts === 1) return route.fulfill({ status:503 });
    return route.fulfill({ json:stats(id === '55' ? { avgPoints:'2nd', avgAssists:'Tied-4th' } : { avgPoints:'9th' }) });
  });
  await page.goto(`/#/g/nba/${EVENT}`);
  const box = page.locator('.panel .box').filter({ has:page.getByRole('heading', { name:/^Season leaders/ }) });
  await expect(box.locator('.lrk')).toHaveText(['1st in NBA', '9th in NBA']);
  expect(requested.sort()).toEqual(['2/55', '2/56', '3/55', '3/56']);
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(box.locator('.lrk')).toHaveText(['1st in NBA', 'T-4th in NBA', '9th in NBA']);
  expect(requested.sort()).toEqual(['2/55', '2/55', '2/56', '3/55', '3/56']);
});

test('preview injury report uses the same status field for filtering and display', async ({ page }) => {
  const summary = nbaSummary('pre');
  summary.injuries = [{ team:TEAM_B, injuries:[
    { athlete:{ id:'55', displayName:'Cleared Player' }, type:{ description:'Active' } },
    { athlete:{ id:'56', displayName:'Unavailable Player' }, type:{ description:'Out' } },
  ] }];
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:summary }));
  await page.goto(`/#/g/nba/${EVENT}`);
  const box = page.locator('.panel .box').filter({ has:page.getByRole('heading', { name:/^Injury report/ }) });
  await expect(box).toContainText('Unavailable Player');
  await expect(box).not.toContainText('Cleared Player');
});

test('an incomplete successful response reports an error and the game can recover', async ({ page }) => {
  await page.clock.install();
  let polls = 0;
  await page.route(/\/summary\?event=/, route =>
    route.fulfill({ json:++polls === 1 ? { message:'Temporarily unavailable' } : nbaSummary() }));
  await page.goto(`/#/g/nba/${EVENT}`);
  await expect(page.locator('#app .err')).toContainText('Game data unavailable');
  await page.clock.runFor(20_100);
  await expect(page.locator('.score-hero')).toBeVisible();
  expect(polls).toBe(2);
});

test('an earlier season response cannot overwrite the selected season', async ({ page }) => {
  const requested = deferred(), release = deferred();
  const schedule = (year, opponent) => ({
    team:TEAM_A, season:{ year },
    events:[{
      id:String(year), date:`${year}-01-15T19:00:00Z`, competitions:[{
        status:{ type:{ state:'post', completed:true } },
        competitors:[
          { team:TEAM_A, homeAway:'home', score:'100', winner:true },
          { team:{ id:'9', abbreviation:'GS', displayName:opponent }, homeAway:'away', score:'90' },
        ],
      }],
    }],
  });
  await page.route(/\/nba\/teams\/5\/schedule\?/, async route => {
    const query = new URL(route.request().url()).searchParams;
    const year = Number(query.get('season') || '2026');
    if (year === 2025) {
      requested.resolve();
      await release.promise;
    }
    return route.fulfill({ json:schedule(year, `Opponent ${year}`) });
  });
  try {
    await page.goto('/#/t/nba/5/schedule');
    await expect(page.getByText('Opponent 2026')).toBeVisible();
    await page.locator('[data-season]').selectOption('2025');
    await requested.promise;
    await page.locator('[data-season]').selectOption('2024');
    await expect(page.getByText('Opponent 2024')).toBeVisible();
    const oldResponse = page.waitForResponse(r => new URL(r.url()).searchParams.get('season') === '2025');
    release.resolve();
    await (await oldResponse).finished();
    await expect(page.locator('[data-season]')).toHaveValue('2024');
    await expect(page.locator('.srow')).toContainText('Opponent 2024');
  } finally {
    release.resolve();
  }
});

test('Bay Area polls its active league more often and keeps scores through an outage', async ({ page }) => {
  await page.clock.install();
  let schedules = 0, boards = 0, score = '6', offline = false;
  const game = {
    id:EVENT, date:new Date().toISOString(), competitions:[{
      status:{ type:{ state:'in', shortDetail:'Bottom 7th' } },
      competitors:[
        { team:{ id:'26', abbreviation:'SF', displayName:'San Francisco Giants' }, homeAway:'home' },
        { team:{ id:'11', abbreviation:'ATH', displayName:'Athletics' }, homeAway:'away', score:'4' },
      ],
    }],
  };
  await page.route(/site\.api\.espn\.com/, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/schedule')) schedules++;
    if (path.endsWith('/scoreboard')) boards++;
    if (offline && path.includes('/mlb/')) return route.fulfill({ status:503 });
    if (path.endsWith('/mlb/scoreboard')) {
      game.competitions[0].competitors[0].score = score;
      return route.fulfill({ json:{ events:[game] } });
    }
    return route.fulfill({ json:{ events:[] } });
  });
  await page.goto('/?view=bayarea#/');
  await expect(page.locator('.card')).toContainText('6');
  expect([schedules, boards]).toEqual([15, 8]); // 2 schedules per team, 1 for the Earthquakes (soccer); 1 scoreboard per league
  score = '7';
  await page.clock.runFor(30_100);
  await expect(page.locator('.card')).toContainText('7');
  expect([schedules, boards]).toEqual([15, 9]); // only the live baseball league refreshes
  score = '8';
  await page.clock.fastForward(300_100);
  await expect(page.locator('.card')).toContainText('8');
  await expect.poll(() => [schedules, boards]).toEqual([30, 17]); // idle leagues are due after five minutes
  offline = true;
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
  await expect(page.locator('.card')).toContainText('8');
  await expect(page.locator('.card .status-stale')).toContainText(/Bottom 7th · score as of \d/); // the card itself says its score is old
  await expect(page.locator('.card .status-live')).toHaveCount(0);
  await expect.poll(() => [schedules, boards]).toEqual([45, 25]); // manual refresh checks all leagues
  offline = false;
  score = '9';
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('.card')).toContainText('9');
  await expect(page.locator('#updated')).toContainText('Updated');
  await expect(page.locator('.card .status-live')).toHaveText('Bottom 7th');
  await expect(page.locator('.card .status-stale')).toHaveCount(0);
});

test('Home polls a league as its game nears the start, then slows down after the final', async ({ page }) => {
  const now = new Date('2026-11-29T22:00:00Z');
  await page.clock.install({ time:now });
  const date = new Date(+now + 30*60_000 + 20_000).toISOString();
  const event = state => ({
    id:EVENT, date, competitions:[{
      date, status:{ type:{ state, completed:state === 'post', shortDetail:state === 'post' ? 'Final' : '1st 9:00' } },
      competitors:[{ team:TEAM_A, homeAway:'home', score:'21', winner:state === 'post' }, { team:TEAM_B, homeAway:'away', score:'16' }],
    }],
  });
  const requests = [];
  let state = 'pre';
  await page.route(/\/nba\/teams\/cle\/schedule\?seasontype=2$/, route => route.fulfill({ json:{ events:[event(state)] } }));
  await page.route(/\/scoreboard$/, route => {
    const league = new URL(route.request().url()).pathname.split('/').at(-2);
    requests.push(league);
    return route.fulfill({ json:{ events:league === 'nba' && state !== 'pre' ? [event(state)] : [] } });
  });
  await page.goto('/#/');
  const card = page.locator('.card[href="#/g/nba/401000001"]');
  await expect(card).toBeVisible();
  await expect.poll(() => requests.length).toBe(3);
  // Returning just before the fast window should leave the idle league alone.
  await page.clock.runFor(12_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.clock.runFor(1_000);
  expect(requests).toHaveLength(3);
  await page.clock.runFor(7_500);
  await expect.poll(() => requests.slice(3)).toEqual(['nba']);

  state = 'in';
  await page.clock.fastForward(30*60_000 + 500);
  await expect(card.locator('.status-live')).toHaveText('1st 9:00');
  state = 'post';
  await page.clock.runFor(30_500);
  await expect(card).toContainText('Final');
  const afterFinal = requests.length;
  await page.clock.runFor(30_500);
  expect(requests).toHaveLength(afterFinal);
});

test('Home stops polling while hidden and resumes only leagues that are due', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(document, 'hidden', { get:() => hidden });
    window.setHidden = value => { hidden = value; document.dispatchEvent(new Event('visibilitychange')); };
  });
  const calls = [];
  const game = nbaSummary('in').header;
  game.date = new Date().toISOString();
  await page.route(/\/scoreboard$/, route => {
    const league = new URL(route.request().url()).pathname.split('/').at(-2);
    calls.push(league);
    return route.fulfill({ json:{ events:league === 'nba' ? [game] : [] } });
  });
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:nbaSummary('post') }));
  await page.goto('/#/');
  await expect(page.locator('.card')).toBeVisible();
  await expect.poll(() => calls.length).toBe(3);
  await page.evaluate(() => window.setHidden(true));
  await page.clock.runFor(31_000);
  expect(calls).toHaveLength(3);
  await page.evaluate(() => window.setHidden(false));
  await expect.poll(() => calls.slice(3)).toEqual(['nba']);
  await page.locator('.card').click();
  await expect(page.locator('.score-hero')).toBeVisible();
  await page.clock.fastForward(301_000);
  expect(calls).toHaveLength(4);
});

test('coming back to Home refreshes a live league that is 10+ seconds old, not idle ones', async ({ page }) => {
  await page.clock.install();
  const calls = [];
  const game = nbaSummary('in').header;
  game.date = new Date().toISOString();
  await page.route(/\/scoreboard$/, route => {
    const league = new URL(route.request().url()).pathname.split('/').at(-2);
    calls.push(league);
    return route.fulfill({ json:{ events:league === 'nba' ? [game] : [] } });
  });
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:nbaSummary('in') }));
  await page.goto('/#/');
  await expect(page.locator('.card')).toBeVisible();
  await expect.poll(() => calls.length).toBe(3);
  // a quick look at a game and straight back: scores are only 3 s old, no refresh
  await page.clock.runFor(3_000);
  await page.locator('.card').click();
  await expect(page.locator('.score-hero')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.card')).toBeVisible();
  expect(calls).toHaveLength(3);
  // 12 s later: the live league refreshes on return, well before its 30 s deadline; idle leagues wait
  await page.locator('.card').click();
  await expect(page.locator('.score-hero')).toBeVisible();
  await page.clock.runFor(9_000);
  await page.goBack();
  // well inside the 30 s deadline (about 13 s have passed): only the return can have triggered it
  await expect.poll(() => calls.slice(3), { timeout:2000 }).toEqual(['nba']);
});

test('an unexpected error refreshing a Home league does not stop it polling', async ({ page }) => {
  await page.clock.install();
  const calls = [];
  const game = nbaSummary('in').header;
  game.date = new Date().toISOString();
  await page.route(/\/scoreboard$/, route => {
    const league = new URL(route.request().url()).pathname.split('/').at(-2);
    calls.push(league);
    return route.fulfill({ json:{ events:league === 'nba' ? [game] : [] } });
  });
  await page.goto('/#/');
  await expect(page.locator('.card')).toBeVisible();
  await expect.poll(() => calls.length).toBe(3);
  // the next refresh blows up after its requests
  await page.evaluate(() => { const real = mergeGames; let once = true; mergeGames = lists => { if (once) { once = false; throw new Error('boom'); } return real(lists); }; });
  await page.clock.runFor(30_500);
  await expect.poll(() => calls.slice(3)).toEqual(['nba']);
  await expect.poll(() => page.evaluate(() => homeLeagues.get('nba').pending)).toBe(false);
  const card = page.locator('.card');
  await expect(card.locator('.status-stale')).toContainText('score as of', { timeout:2000 });
  await expect(card.locator('.sc')).toHaveText(['40', '44']);
  await page.clock.runFor(30_500);
  await expect.poll(() => calls.slice(3)).toEqual(['nba', 'nba']);
  await expect(card.locator('.status-live')).toBeVisible();
});

test('NHL samples retry failed faceoffs and stop upstream calls at the cap', async ({ page }) => {
  let plays = 0, personnelCalls = 0;
  await page.route(/\/nhl\/events\/456\/competitions\/456\/plays\?limit=1000$/, route => {
    plays++;
    return route.fulfill({ json:{ items:[{
      id:'faceoff', type:{ text:'Faceoff' },
      personnel:{ $ref:'https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl/faceoff/personnel' },
    }] } });
  });
  await page.route(/\/faceoff\/personnel$/, route =>
    ++personnelCalls === 1 ? route.fulfill({ status:503 }) : route.fulfill({ json:{playPersonnel:[]} }));
  await page.goto('/#/');
  const samples = await page.evaluate(async () => {
    const seen = Object.fromEntries(Array.from({ length:89 }, (_, i) => [String(i), true]));
    const lines = { seen, samples:Array.from({ length:89 }, () => ({})) };
    const game = { id:'456', nx:{ lines } }, g = { league:'nhl', s:{ plays:[] } };
    await nhlLoadLines(game, g);
    const afterFailure = lines.samples.length;
    await nhlLoadLines(game, g);
    await nhlLoadLines(game, g);
    return [afterFailure, lines.samples.length];
  });
  expect(samples).toEqual([89, 90]);
  expect([plays, personnelCalls]).toEqual([2, 2]);
});

test('NHL Pregame uses season leaders and fetches ranks for those players on open', async ({ page }) => {
  const summary = nbaSummary();
  const [home, away] = summary.header.competitions[0].competitors;
  home.team = { id:'17', abbreviation:'COL', displayName:'Colorado Avalanche' };
  away.team = { id:'18', abbreviation:'SJ', displayName:'San Jose Sharks' };
  summary.leaders = [home, away].map(({ team }) => ({ team, leaders:[
    { name:'goals', displayName:'Goals', leaders:[{ athlete:{ id:'90', displayName:'Game Scorer' }, displayValue:'2' }] },
  ] }));
  const skater = (id, displayName, goals, assists) => ({ athlete:{ id, displayName }, statistics:[{ stats:
    Object.entries({ goals, assists, points:goals + assists }).map(([name, value]) => ({ name, value, displayValue:String(value) })),
  }] });
  const ranks = [];
  await page.route(/\/summary\?event=/, r => r.fulfill({ json:summary }));
  await page.route(/\/nhl\/teams\/(17|18)\/athletes\/statistics\?/, r => {
    const leaders = r.request().url().includes('/teams/18/')
      ? [skater('51', 'Season Goal Leader', 12, 4), skater('52', 'Season Assist Leader', 7, 18)]
      : [skater('53', 'Colorado Season Leader', 20, 11)];
    return r.fulfill({ json:{ results:[{ name:'team', leaders }] } });
  });
  await page.route(/\/nhl\/seasons\/2026\/types\/2\/athletes\/\d+\/statistics$/, r => {
    ranks.push(r.request().url().split('/').at(-2));
    return r.fulfill({ json:{ splits:{ categories:[{ stats:
      ['goals', 'assists', 'points'].map(name => ({ name, rankDisplayValue:'Tied-5th' })),
    }] } } });
  });
  await page.goto('/#/g/nhl/' + EVENT);
  const pregame = page.getByRole('tab', { name:'Pregame' });
  await expect(pregame).toBeVisible();
  expect(ranks).toEqual([]);
  await pregame.click();
  const leaders = page.locator('.panel .box').filter({ has:page.getByRole('heading', { name:/Season leaders/ }) });
  await expect(leaders.locator('li .num')).toHaveText(['12', '18', '25', '20', '11', '31'], { timeout:4000 });
  await expect(leaders.locator('li .nm')).toHaveText([
    'Season Goal Leader', 'Season Assist Leader', 'Season Assist Leader',
    'Colorado Season Leader', 'Colorado Season Leader', 'Colorado Season Leader',
  ]);
  await expect(leaders.locator('.lrk')).toHaveText(Array(6).fill('T-5th in NHL'));
  expect(ranks.sort()).toEqual(['51', '52', '53']);
});

test('NHL header labels intermissions and only counts down to play that can resume', async ({ page }) => {
  const summary = nbaSummary();
  const competition = summary.header.competitions[0];
  await page.route(/\/summary\?event=/, r => r.fulfill({ json:summary }));
  const setBreak = (period, shortDetail, [home, away] = [2, 2], name = 'STATUS_END_PERIOD') => {
    competition.status = { period, displayClock:'0:00', type:{ state:'in', name, shortDetail } };
    competition.competitors[0].score = String(home);
    competition.competitors[1].score = String(away);
  };
  setBreak(1, 'End of 1st');
  await page.goto('/#/g/nhl/' + EVENT);
  const headline = page.locator('.hmid .st'), clock = page.locator('#breakclock');
  const refresh = page.getByRole('button', { name:'Refresh now' });
  await expect(headline).toHaveText('1st Intermission', { timeout:4000 });
  await expect(clock).toContainText('left');

  setBreak(2, 'End of 2nd', [2, 2], 'STATUS_IN_PROGRESS');
  await refresh.click();
  await expect(headline).toHaveText('2nd Intermission');
  await expect(clock).toContainText('left');

  setBreak(3, 'End of 3rd');
  await refresh.click();
  await expect(headline).toHaveText('End of Regulation');
  await expect(clock).toContainText('left');

  setBreak(4, 'End of OT', [2, 2], 'STATUS_IN_PROGRESS');
  await refresh.click();
  await expect(headline).toHaveText('End of OT');
  await expect(clock).toContainText('left');

  // the shootout decides a regular-season game: final before ESPN makes it official
  setBreak(5, 'End of Shootout');
  await refresh.click();
  await expect(headline).toHaveText('Final/SO');
  await expect(clock).toHaveCount(0);

  summary.header.season.type = 3;
  setBreak(5, 'End of 2nd OT');
  await refresh.click();
  await expect(headline).toHaveText('End of 2OT');
  await expect(clock).toContainText('left');

  // decided at the end of regulation: no overtime coming, so it's final, not a break; ESPN's detail text and missing
  // winner flags don't leak into the header
  setBreak(3, 'End of 3rd', [3, 2]);
  competition.status.type.detail = 'End of 3rd';
  competition.competitors.forEach(c => { delete c.winner; });
  await refresh.click();
  await expect(headline).toHaveText('Final');
  await expect(clock).toHaveCount(0);
  await expect(page.locator('.hteam.win')).toHaveCount(1);
  await expect(page.locator('.hteam.lose')).toHaveCount(1);
  competition.status.type = { state:'post', name:'STATUS_FINAL', detail:'Final' };
  await refresh.click();
  await expect(headline).toHaveText('Final');
  await expect(clock).toHaveCount(0);
});

test('team stats render while NHL rank requests are capped and then cached', async ({ page }) => {
  await page.clock.install();
  const release = deferred(), fullBatch = deferred();
  const team = { id:'1', abbreviation:'TEST', displayName:'Test Hockey Team' };
  const entries = Array.from({ length:24 }, (_, i) => ({ team:{ id:String(i+1) } }));
  const season = { year:2027 };
  let rankRequests = 0;
  await page.route(/site\.api\.espn\.com.*\/nhl\/teams\/1\/schedule/, r =>
    r.fulfill({ json:{ team, season, events:[] } }));
  await page.route(/site\.api\.espn\.com.*\/nhl\/teams\/1\/statistics/, r =>
    r.fulfill({ json:{ requestedSeason:season } }));
  await page.route(/site\.api\.espn\.com.*\/nhl\/teams\/1\/athletes\/statistics/, r =>
    r.fulfill({ json:{ requestedSeason:season, results:[{ name:'team', leaders:[{
      athlete:{ id:'99', displayName:'Test Skater' }, statistics:[{ stats:[{ name:'goals', value:4, displayValue:'4' }] }],
    }] }] } }));
  await page.route(/site\.api\.espn\.com.*\/nhl\/standings\?season=2027$/, r =>
    r.fulfill({ json:{ children:[{ standings:{ entries } }] } }));
  await page.route(/sports\.core\.api\.espn\.com.*\/nhl\/seasons\/2027\/types\/2\/teams\/\d+\/statistics$/, async r => {
    if (++rankRequests === 6) fullBatch.resolve();
    await release.promise;
    await r.fulfill({ json:{ splits:{ categories:[
      { name:'general', stats:[{ name:'games', value:2 }] },
      { name:'offensive', stats:[{ name:'goals', value:5 }] },
    ] } } });
  });
  try {
    await page.goto('/#/t/nhl/1/stats');
    await fullBatch.promise;
    await expect(page.getByText('Test Skater')).toBeVisible({ timeout:2000 });
    expect(rankRequests).toBe(6);
    release.resolve();
    await expect(page.locator('.rk').first()).toBeVisible();
    expect(rankRequests).toBe(24);
    await page.getByRole('button', { name:'Refresh now' }).click();
    await expect(page.locator('.rk').first()).toBeVisible();
    expect(rankRequests).toBe(24);
    await page.clock.fastForward(300_100);
    await page.getByRole('button', { name:'Refresh now' }).click();
    await expect.poll(() => rankRequests).toBe(48);
    await expect(page.locator('.rk').first()).toBeVisible();
  } finally {
    release.resolve();
  }
});

test('NBA daily scoreboards are reused across adjacent Eastern dates', async ({ page }) => {
  await page.clock.install({ time:new Date('2026-11-01T04:30:00Z') });
  const days = [];
  await page.route(/\/nba\/scoreboard\?dates=/, r => {
    days.push(new URL(r.request().url()).searchParams.get('dates'));
    return r.fulfill({ json:{ events:[] } });
  });
  await page.goto('/#/');
  await page.evaluate(() => nbaLast10(2027, new Date(), {}, () => true));
  expect(days.sort()).toEqual(['20261026','20261027','20261028','20261029','20261030','20261031','20261101']);
  await page.evaluate(() => nbaLast10(2027, new Date('2026-11-02T05:30:00Z'), {}, () => true));
  expect(days).toHaveLength(8);
  expect(days[7]).toBe('20261102');
});

test('a corrected final from a refreshed schedule wins over an older cached scoreboard', async ({ page }) => {
  let scheduleScore = '100', scoreboardDown = false;
  const result = score => ({
    id:EVENT,
    date:new Date().toISOString(),
    competitions:[{
      status:{ type:{ state:'post', completed:true, shortDetail:'Final' } },
      competitors:[
        { team:TEAM_A, homeAway:'home', score, winner:true },
        { team:TEAM_B, homeAway:'away', score:'97' },
      ],
    }],
  });
  await page.route(/\/nba\/teams\/cle\/schedule\?seasontype=2$/, route =>
    route.fulfill({ json:{ events:[result(scheduleScore)] } }));
  await page.route(/\/nba\/scoreboard$/, route => scoreboardDown
    ? route.fulfill({ status:503 })
    : route.fulfill({ json:{ events:[result('100')] } }));
  await page.goto('/#/');
  const scores = page.locator('.card .sc');
  await expect(scores).toHaveText(['97', '100']);

  scheduleScore = '101';
  scoreboardDown = true;
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
  await expect(scores).toHaveText(['97', '101']);
  scoreboardDown = false;
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('#updated')).toContainText('Updated');
  await expect(scores).toHaveText(['97', '101']);
});

test('Home, Team Schedule and Gamecast preserve a confirmed final and share fresh schedule requests', async ({ page }) => {
  const now = new Date('2026-11-29T22:00:00Z');
  await page.clock.install({ time:now });
  const event = (state, score) => ({
    id:EVENT, date:now.toISOString(), season:{ year:2027, type:2 }, lastUpdatedAt:now.toISOString(),
    competitions:[{
      date:now.toISOString(), status:{ type:{ state, completed:state === 'post', shortDetail:state === 'post' ? 'Final' : '4th 3:00' } },
      competitors:[{ team:TEAM_A, homeAway:'home', score, winner:true }, { team:TEAM_B, homeAway:'away', score:'97' }],
    }],
  });
  const scheduleRequests = [];
  let schedulesDown = false, boards = 0, summaries = 0;
  await page.route(/\/nba\/teams\/(?:5|cle)\/schedule\?/, route => {
    const url = new URL(route.request().url());
    scheduleRequests.push(url.pathname + url.search);
    if (schedulesDown) return route.fulfill({ status:503 });
    return route.fulfill({ json:{ team:TEAM_A, season:{ year:2027 },
      events:url.searchParams.get('seasontype') === '2' ? [event('post', '102')] : [] } });
  });
  await page.route(/\/nba\/scoreboard$/, route => {
    boards++;
    return schedulesDown ? route.fulfill({ status:503 }) : route.fulfill({ json:{ events:[event('in', '99')] } });
  });
  await page.route(/\/nba\/summary\?event=/, route => {
    const corrected = ++summaries > 1;
    const { competitions, season } = event(corrected ? 'post' : 'in', corrected ? '103' : '99');
    return route.fulfill({ json:{ header:{ competitions, season }, meta:{ lastUpdatedAt:new Date(+now + 60_000).toISOString() } } });
  });

  await page.goto('/#/');
  await expect(page.locator('.card .sc')).toHaveText(['97', '102']);
  await expect(page.locator('.card')).toContainText('Final');
  await page.locator('.quick a[href="#/t/nba/5"]').click();
  await page.getByRole('tab', { name:'Schedule' }).click();
  await expect(page.locator('.srow')).toContainText('102–97');
  expect(scheduleRequests).toHaveLength(2);
  expect(boards).toBe(1);

  schedulesDown = true;
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
  await expect(page.locator('.srow')).toContainText('102–97');
  await page.locator('.srow').click();
  await expect(page.locator('.score-hero')).toContainText('Final');
  await expect(page.locator('.score-hero')).toContainText('102');
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('.score-hero')).toContainText('103');
  // the game's back link returns to the team schedule it was opened from, which shows the corrected final too
  await expect(page.locator('#app .back')).toHaveText(/ schedule$/);
  await page.locator('#app .back').click();
  await expect(page.locator('.srow')).toContainText('103–97');
  await page.locator('#app .back').click();
  await expect(page.locator('.card .sc')).toHaveText(['97', '103']);
});

test('a corrected final from either tracked team updates their shared card', async ({ page }) => {
  await withPairView(page);
  let outage = false;
  const result = score => ({
    id:EVENT,
    date:new Date().toISOString(),
    competitions:[{
      status:{ type:{ state:'post', completed:true, shortDetail:'Final' } },
      competitors:[
        { team:{ id:'26', abbreviation:'SF', displayName:'Giants' }, homeAway:'home', score, winner:true },
        { team:{ id:'11', abbreviation:'ATH', displayName:'Athletics' }, homeAway:'away', score:'3' },
      ],
    }],
  });
  await page.route(/\/mlb\/scoreboard$|\/mlb\/teams\/sf\/schedule\?seasontype=2$/, route => outage
    ? route.fulfill({ status:503 })
    : route.fulfill({ json:{ events:[result('5')] } }));
  await page.route(/\/mlb\/teams\/ath\/schedule\?seasontype=2$/, route =>
    route.fulfill({ json:{ events:[result(outage ? '6' : '5')] } }));
  await page.goto('/?view=pair#/');
  const scores = page.locator('.card .sc');
  await expect(scores).toHaveText(['3', '5']);

  outage = true;
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
  await expect(scores).toHaveText(['3', '6']);
  for (const key of ['giants', 'athletics']) {
    await page.locator(`[data-filter="${key}"]`).click();
    await expect(scores).toHaveText(['3', '6']);
  }
});

test('team schedule has a Today section, and a game later today turns live without a reload', async ({ page }) => {
  await page.clock.install({ time:new Date('2026-01-15T10:00:00-08:00') });
  let tonight = 'pre';
  const game = (id, iso, state, scores) => ({
    id, date:new Date(iso).toISOString(), competitions:[{
      status:{ type:{ state, completed:state === 'post', shortDetail:state === 'in' ? '1st 8:00' : state === 'post' ? 'Final' : '' } },
      competitors:[
        { team:TEAM_A, homeAway:'home', score:scores?.[0], winner:state === 'post' && +scores[0] > +scores[1] },
        { team:{ ...TEAM_B, displayName:`Opponent ${id}` }, homeAway:'away', score:scores?.[1] },
      ],
    }],
  });
  await page.route(/\/nba\/teams\/5\/schedule\?/, route => route.fulfill({ json:{ team:TEAM_A, season:{ year:2026 }, events:[
    game('1', '2026-01-14T19:00:00-08:00', 'post', ['100', '90']),  // yesterday
    game('2', '2026-01-15T09:30:00-08:00', 'post', ['95', '99']),   // this morning (international game)
    game('3', '2026-01-15T19:00:00-08:00', tonight, tonight === 'pre' ? null : ['2', '0']),
    game('4', '2026-01-16T19:00:00-08:00', 'pre'),                  // tomorrow
  ] } }));
  await page.goto('/#/t/nba/5/schedule');
  const section = title => page.locator('section', { has:page.locator('h2.sec', { hasText:title }) }).locator('.srow .sopp .nm');
  await expect(section('Today')).toHaveText(['Opponent 2', 'Opponent 3']);
  await expect(section('Upcoming')).toHaveText(['Opponent 4']);
  await expect(section('Results')).toHaveText(['Opponent 1']);
  await expect(page.locator('.toolbar')).toContainText('1–1 in completed games'); // today's final still counts

  tonight = 'in';
  await page.clock.fastForward('09:00:30'); // past the 7 PM start: the page refreshes on its own (in 30-minute steps until then)
  await expect(page.locator('section', { hasText:'Today' }).locator('.status-live')).toContainText('2–0');
});

test('MLS team page: draws show as D, the record is W-L-D, and a match only on the scoreboard shows in Today', async ({ page }) => {
  const QUAKES = { id:'191', abbreviation:'SJ', displayName:'San Jose Earthquakes', shortDisplayName:'San Jose' };
  const match = (id, iso, state, mine, theirs) => ({
    id, date:new Date(iso).toISOString(), seasonType:{ name:'Regular Season' }, competitions:[{
      status:{ type:{ state, completed:state === 'post', shortDetail:state === 'in' ? "52'" : 'FT' } },
      competitors:[
        { team:QUAKES, homeAway:'home', score:mine, winner:state === 'post' && +mine > +theirs },
        { team:{ id:`9${id}`, abbreviation:`O${id}`, displayName:`Opponent ${id}` }, homeAway:'away', score:theirs, winner:state === 'post' && +theirs > +mine },
      ],
    }],
  });
  await page.route(/\/soccer\/usa\.1\/teams\/191\/schedule$/, route => route.fulfill({ json:{ team:QUAKES, season:{ year:2026 }, events:[
    match('1', '2026-10-01T19:00:00-07:00', 'post', '2', '1'),
    match('2', '2026-10-08T19:00:00-07:00', 'post', '1', '1'),
    match('3', '2026-10-15T19:00:00-07:00', 'post', '0', '3'),
  ] } }));
  await page.route(/\/soccer\/usa\.1\/scoreboard/, route => route.fulfill({ json:{ events:[{ ...match('4', new Date().toISOString(), 'in', '1', '0'), seasonType:{ name:'Western Conference Playoffs - Round One' } }] } }));
  await page.goto('/?view=bayarea#/t/usa.1/191/schedule');
  await expect(page.locator('.toolbar')).toContainText('1–1–1 in completed games');
  await expect(page.locator('.srow .wl')).toHaveText(['W', 'D', 'L'].reverse());
  const today = page.locator('section', { has:page.locator('h2.sec', { hasText:'Today' }) });
  await expect(today.locator('.srow')).toContainText('Opponent 4');
  await expect(today.locator('.playoff-meta')).toHaveText('Playoffs · Western Conference First Round');
});
