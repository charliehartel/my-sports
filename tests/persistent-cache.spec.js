const { test, expect } = require('@playwright/test');

const ESPN = /^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//;
const NOW = new Date('2026-11-29T22:00:00Z');
const WARRIORS = { id:'9', abbreviation:'GS', displayName:'Golden State Warriors' };
const CAVS = { id:'5', abbreviation:'CLE', displayName:'Cleveland Cavaliers' };
const BULLS = { id:'4', abbreviation:'CHI', displayName:'Chicago Bulls' };
const EVENT = '401800001', SECOND_EVENT = '401800002';

function game(id, home, state, score){
  const date = NOW.toISOString();
  return { id, date, season:{ year:2027, type:2 }, competitions:[{
    date, status:{ period:4, type:{ state, completed:state === 'post', shortDetail:state === 'post' ? 'Final' : '4th 2:00' } },
    competitors:[
      { team:home, homeAway:'home', score, winner:state === 'post' },
      { team:BULLS, homeAway:'away', score:'97' },
    ],
  }] };
}
const card = (page, id) => page.locator(`.card[href="#/g/nba/${id}"]`);
const saved = (page, name, key) => page.evaluate(({ name, key }) => readSportsCache(name, key), { name, key });
function deferred(){
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time:NOW });
  await page.route(ESPN, route => route.fulfill({ json:{ events:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route(/raw\.githubusercontent\.com\/.*news\.json/, route => route.fulfill({ json:{ items:[], sources:[] } }));
});

test('a Bay Area reload reuses all 15 schedules and keeps a corrected final ahead of delayed score feeds', async ({ page }) => {
  let schedules = 0, scoreboardRequests = 0, boardState = 'post';
  const pending = deferred(), release = deferred();
  await page.route(/site\.api\.espn\.com/, async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/schedule')) {
      schedules++;
      const mine = url.pathname.endsWith('/nba/teams/gs/schedule');
      return route.fulfill({ json:{ team:mine ? WARRIORS : undefined, season:{ year:2027 },
        events:mine && url.searchParams.get('seasontype') === '2' ? [game(EVENT, WARRIORS, 'pre')] : [] } });
    }
    if (url.pathname.endsWith('/nba/scoreboard')) {
      if (++scoreboardRequests === 2) { pending.resolve(); await release.promise; }
      return route.fulfill({ json:{ events:[game(EVENT, WARRIORS, boardState, boardState === 'post' ? '101' : '99')] } });
    }
    if (url.pathname.endsWith('/nba/summary')) {
      const { competitions, season } = game(EVENT, WARRIORS, 'post', '102');
      return route.fulfill({ json:{ header:{ competitions, season }, meta:{ lastUpdatedAt:new Date(+NOW + 1000).toISOString() } } });
    }
    return route.fulfill({ json:{ events:[] } });
  });
  try {
    await page.goto('/?view=bayarea#/');
    const scores = card(page, EVENT).locator('.sc');
    await expect(scores).toHaveText(['97', '101']);
    await expect.poll(async () => (await saved(page, 'schedules'))?.length).toBe(15);
    expect(schedules).toBe(15);

    await card(page, EVENT).click();
    await expect(page.locator('.score-hero')).toContainText('102');
    const key = `nba:${EVENT}`;
    await expect.poll(async () => (await saved(page, 'finals', key))?.result.home.score).toBe('102');
    await page.locator('#app .back').click();
    await expect(scores).toHaveText(['97', '102']);
    expect(scoreboardRequests).toBe(1);

    boardState = 'in';
    await page.reload();
    await pending.promise;
    await expect(scores).toHaveText(['97', '102']);
    await expect(page.locator('#updated')).toHaveText('Checking ESPN…');
    expect(schedules).toBe(15);
    release.resolve();
    await expect(page.locator('#updated')).toContainText('Updated');
    await expect(card(page, EVENT)).toContainText('Final');
    await expect(scores).toHaveText(['97', '102']);

    boardState = 'post'; // ESPN can also repeat the same uncorrected final
    await page.getByRole('button', { name:'Refresh now' }).click();
    await expect.poll(() => scoreboardRequests).toBe(3);
    await expect.poll(() => page.evaluate(id => {
      const entry = homeLeagues.get('nba');
      return entry.pending ? null : entry.result.games.find(g => g.id === id)?.home.score;
    }, EVENT)).toBe('102');
    await expect(scores).toHaveText(['97', '102']);
  } finally { release.resolve(); }
});

test('expired saved schedules and scoreboard-only finals render before ESPN and stay visible during an outage', async ({ page }) => {
  let offline = false, scheduleAttempts = 0;
  const release = deferred();
  await page.route(/site\.api\.espn\.com/, async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (path.endsWith('/schedule')) scheduleAttempts++;
    if (offline) {
      await release.promise;
      return route.fulfill({ status:503 });
    }
    if (/\/nba\/teams\/(cle|5)\/schedule$/.test(path)) {
      return route.fulfill({ json:{ team:CAVS, season:{ year:2027 },
        events:url.searchParams.get('seasontype') === '2' ? [game(EVENT, CAVS, 'in', '99')] : [] } });
    }
    if (path.endsWith('/nba/scoreboard')) return route.fulfill({ json:{ events:[game(SECOND_EVENT, CAVS, 'post', '103')] } });
    return route.fulfill({ json:{ events:[] } });
  });
  try {
    await page.goto('/#/');
    await expect(card(page, SECOND_EVENT)).toContainText('Final');
    await expect.poll(async () => (await saved(page, 'schedules'))?.length).toBe(6);
    await expect.poll(async () => (await saved(page, 'finals', `nba:${SECOND_EVENT}`))?.result.home.score).toBe('103');

    offline = true;
    await page.clock.setSystemTime(new Date(+NOW + 6*60e3));
    await page.reload();
    await expect(card(page, EVENT).locator('.status-stale')).toContainText('score as of');
    await expect(card(page, SECOND_EVENT)).toContainText('Final');
    await expect.poll(() => scheduleAttempts).toBe(12);
    release.resolve();
    await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
    await expect(card(page, EVENT).locator('.sc')).toHaveText(['97', '99']);
    await expect(card(page, SECOND_EVENT).locator('.sc')).toHaveText(['97', '103']);

    await page.goto('/#/t/nba/5/schedule');
    await page.reload();
    await expect(page.locator('.team-hero')).toContainText('Cleveland Cavaliers');
    await expect(page.locator(`.srow[href="#/g/nba/${EVENT}"] .status-stale`)).toContainText('as of');
    await expect(page.locator(`.srow[href="#/g/nba/${SECOND_EVENT}"]`)).toContainText('103–97');
    await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');

    // After the schedule fallback expires, keep the recent confirmed final and drop the old live score.
    await page.clock.setSystemTime(new Date(+NOW + 25*3600e3));
    await page.goto('/#/');
    await page.reload();
    await expect(card(page, SECOND_EVENT)).toContainText('Final');
    await expect(page.locator('#app .loading')).toHaveCount(0);
    await expect(card(page, EVENT)).toHaveCount(0);
  } finally { release.resolve(); }
});

test('Home still loads scores when IndexedDB is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { get(){ throw new Error('storage unavailable'); } });
  });
  await page.route(/\/nba\/scoreboard$/, route => route.fulfill({ json:{ events:[game(EVENT, CAVS, 'in', '99')] } }));
  await page.goto('/#/');
  await expect(card(page, EVENT).locator('.status-live')).toHaveText('4th 2:00');
  await expect(card(page, EVENT).locator('.sc')).toHaveText(['97', '99']);
  await expect(page.locator('#updated')).toContainText('Updated');
});

test('saved rows from an older shape are ignored after a reload', async ({ page }) => {
  let schedules = 0;
  await page.route(/\/teams\/[^/]+\/schedule/, route => { schedules++; return route.fulfill({ json:{ team:WARRIORS, events:[game(EVENT, WARRIORS, 'pre')] } }); });
  await page.goto('/?view=bayarea#/');
  await expect(card(page, EVENT)).toBeVisible();
  const first = schedules;
  // rewrite every saved schedule as an older shape, as a previous version of the app would have left it
  await page.evaluate(async () => {
    const db = await sportsCache();
    const rows = await readSportsCache('schedules');
    await new Promise(done => { const tx = db.transaction('schedules', 'readwrite'); for (const r of rows) tx.objectStore('schedules').put({ ...r, v:0 }); tx.oncomplete = done; });
  });
  await page.reload();
  await expect(card(page, EVENT)).toBeVisible();
  await expect.poll(() => schedules - first).toBeGreaterThanOrEqual(first); // every schedule asked ESPN again
  expect((await saved(page, 'schedules')).every(r => r.v === 1)).toBe(true); // and was saved again in the current shape
});

test('a forced schedule refresh asks ESPN without waiting on browser storage', async ({ page }) => {
  await page.goto('/#/');
  const r = await page.evaluate(async () => {
    readSportsCache = () => new Promise(() => {}); // storage that never answers
    const realFetch = window.fetch;
    const asks = []; window.fetch = (url, opts) => { if (/\/teams\/9[89]\/schedule/.test(String(url))) asks.push(String(url).match(/teams\/(\d+)/)[1]); return realFetch(url, opts); };
    const url = `${API}/basketball/nba/teams/99/schedule?seasontype=2`;
    teamSchedule(url, '99', 0).catch(() => {});
    teamSchedule(url.replace('99', '98'), '98').catch(() => {});
    await new Promise(r => setTimeout(r, 50));
    window.fetch = realFetch;
    return asks;
  });
  expect(r).toEqual(['99']); // only the forced one: the normal path still waits to see if a saved copy is fresh enough
});

test('Refresh now on a cold Team Schedule starts ESPN requests while storage is pending', async ({ page }) => {
  await page.clock.pauseAt(new Date(+NOW + 60e3));
  await page.addInitScript(() => {
    const request = {};
    Object.defineProperty(indexedDB, 'open', { value:() => request });
    window.releaseSportsCache = () => request.onerror();
  });
  const requests = [];
  await page.route(/\/nba\/(teams\/5\/schedule|scoreboard)(\?|$)/, route => {
    const url = new URL(route.request().url());
    const seasonType = url.searchParams.get('seasontype');
    requests.push(seasonType || 'scoreboard');
    return route.fulfill({ json:{ team:CAVS, season:{ year:2027 },
      events:seasonType === '2' ? [game(EVENT, CAVS, 'post', '101')] : [] } });
  });

  await page.goto('/#/t/nba/5/schedule');
  await expect(page.locator('#app .loading')).toHaveText('Loading team…');
  expect(requests).toEqual([]);
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect.poll(() => [...requests].sort(), { timeout:3000 }).toEqual(['2', '3', 'scoreboard']);
  await page.evaluate(() => window.releaseSportsCache());
  await expect(page.locator(`.srow[href="#/g/nba/${EVENT}"]`)).toContainText('101–97');
  await expect(page.locator('#updated')).toContainText('Updated');
  expect(requests.sort()).toEqual(['2', '3', 'scoreboard']);
});
