const { test, expect } = require('@playwright/test');

const NOW = new Date('2026-11-30T17:00:00Z');
const snapshotUrl = '**/nhl-rookie-data/rookies.json';
const metric = (total, rank, movement = 0, tied = false) => ({ total, rank, movement, tied });
const player = (id, name, team, goals, assists, points) => ({ id, name, team, stats:{ goals, assists, points } });
const snapshot = { season:20262027, through:'2026-11-29', previousThrough:'2026-11-28', players:[
  { ...player(8486103, 'Ivar Stenberg', 'SJS', metric(4, 12, 2, true), metric(5, 22, -1), metric(9, 14)), position:'LW' },
  player(2, 'Sharks Rookie', 'SJS', metric(3, 20), metric(8, 10, 1, true), metric(11, 12)),
  player(3, 'Roman Kantserov', 'CHI', metric(15, 1), metric(5, 22, 0, true), metric(20, 2)),
  player(4, 'Anton Frondell', 'CHI', metric(4, 12, 0, true), metric(8, 10, 1, true), metric(12, 8, 3, true)),
  player(5, 'Chicago Depth', 'CHI', metric(3, 20), metric(4, 26), metric(7, 27)),
  { ...player(6, 'Trevor Connelly', 'VGK', metric(12, 2), metric(9, 8), metric(21, 1)), position:'LW' },
] };

async function mockOverview(page, id, abbr, name, time = NOW){
  await page.clock.install({ time });
  await page.route(/^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//, route =>
    route.fulfill({ json:{ events:[], results:[], children:[] } }));
  await page.route(new RegExp(`/teams/${id}/schedule(?:\\?|$)`), route =>
    route.fulfill({ json:{ team:{ id, abbreviation:abbr, displayName:name }, season:{ year:2027 }, events:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route('**/news-data/news.json', route => route.fulfill({ json:{ items:[], sources:[] } }));
}

const ROOKIE_QUERY = 'gameTypeId=2 and isRookie="1" and seasonId<=20262027 and seasonId>=20262027';
const game = (playerId, gameId, gameDate, teamAbbrev, goals, assists, positionCode = 'C') => ({
  playerId, gameId, gameDate, skaterFullName:`Player ${playerId}`, teamAbbrev, positionCode, goals, assists, points:goals + assists,
});

// NHL Stats takes only its canonical query (a season range, isRookie quoted, keys in order) and no date cutoff on
// season totals: the collector asks once for every rookie game and adds them up through each day.
test('collector uses consecutive Pacific game dates and league-wide competition ranks', async () => {
  const { collectRookies } = await import('../scripts/nhl-rookies.mjs');
  const games = [
    game(1, 11, '2026-11-20', 'SJS', 8, 7), game(1, 18, '2026-11-28', 'SJS', 1, 1), game(1, 19, '2026-11-29', 'SJS', 5, 5), // the 29th is after the cutoff
    game(2, 12, '2026-11-20', 'CHI', 10, 7),
    game(3, 13, '2026-11-20', 'DET', 7, 10), game(3, 17, '2026-11-28', 'CHI', 2, 1), // traded: his latest club counts
    game(4, 16, '2026-11-28', 'VGK', 2, 4), // debut: no rank the day before
  ];
  const requests = [];
  const request = async (query, options) => {
    requests.push({ query, options });
    return { data:games, total:games.length };
  };
  const result = await collectRookies(new Date('2026-11-30T06:00:00Z'), request);
  expect(result).toMatchObject({ season:20262027, through:'2026-11-28', previousThrough:'2026-11-27' });
  expect(requests.map(r => [r.query, r.options.isGame])).toEqual([[ROOKIE_QUERY, 'true']]);
  const rookies = Object.fromEntries(result.players.map(p => [p.id, p]));
  expect(rookies[1].stats.points).toEqual(metric(17, 2, 1, true));
  expect(rookies[1].stats.goals).toEqual(metric(9, 2, 0, true));
  expect(rookies[3].team).toBe('CHI');
  expect(rookies[4].stats.goals).toEqual(metric(2, 4, null));
  await expect(collectRookies(NOW, async () => ({ data:games, total:games.length + 1 })))
    .rejects.toThrow('Incomplete NHL rookie standings');
  await expect(collectRookies(NOW, async () => ({ data:[...games, games[0]], total:games.length + 1 })))
    .rejects.toThrow('Invalid skater in NHL rookie standings'); // the same game twice
});

test('evening collector adds live and final games to yesterday once and ranks across teams', async () => {
  const { collectRookies, collectScheduledRookies } = await import('../scripts/nhl-rookies.mjs');
  const now = new Date('2026-11-30T03:17:00Z'); // 7:17 PM Pacific on Nov 29
  const stats = (goals, assists) => ({ goals, assists, points:goals + assists });
  // through yesterday: Player 1 (SJS) 5-2, Player 2 (BOS) 3-5; today's official entries: Players 2 and 3
  const season = [game(1, 1, '2026-11-20', 'SJS', 5, 2, 'L'), game(2, 2, '2026-11-20', 'BOS', 3, 5, 'D'),
    game(2, 3, '2026-11-29', 'BOS', 2, 0, 'D'), game(3, 3, '2026-11-29', 'VGK', 0, 1, 'C')];
  const calls = [];
  const request = async (query, options) => {
    calls.push([query, options.isGame]);
    return { data:season, total:season.length };
  };
  const scheduled = (id, gameState, gameScheduleState = 'OK') => ({ id, gameState, gameScheduleState, gameType:2, season:20262027 });
  const line = (playerId, position, goals, assists) => ({ playerId, position, ...stats(goals, assists) });
  const box = (id, gameState, abbrev, lines) => ({
    id, gameState, awayTeam:{ abbrev }, homeTeam:{ abbrev:'EDM' },
    playerByGameStats:{ awayTeam:{ forwards:lines, defense:[] }, homeTeam:{ forwards:[], defense:[] } },
  });
  const webCalls = [];
  const requestGame = async path => {
    webCalls.push(path);
    if (path.startsWith('score/')) return { games:[scheduled(101, 'LIVE'), scheduled(102, 'OFF'), scheduled(103, 'FUT'), scheduled(104, 'FUT', 'PPD')] };
    if (path.includes('/101/')) return box(101, 'LIVE', 'SJS', [line(1, 'C', 1, 2), line(99, 'C', 2, 3)]);
    return box(102, 'OFF', 'BOS', [line(2, 'D', 2, 0), line(3, 'C', 0, 1)]);
  };
  const result = await collectScheduledRookies(now, request, requestGame);
  expect(result).toMatchObject({ through:'2026-11-29', previousThrough:'2026-11-28', updatedAt:now.toISOString() });
  expect(calls).toEqual([[ROOKIE_QUERY, 'true']]);
  expect(webCalls).toEqual(['score/2026-11-29', 'gamecenter/101/boxscore', 'gamecenter/102/boxscore']);
  expect(result.players).toEqual([
    { ...player(1, 'Player 1', 'SJS', metric(6, 1), metric(4, 2), metric(10, 1, 1, true)), position:'C' },
    { ...player(2, 'Player 2', 'BOS', metric(5, 2), metric(5, 1), metric(10, 1, 0, true)), position:'D' },
    { ...player(3, 'Player 3', 'BOS', metric(0, 3, null), metric(1, 3, null), metric(1, 3, null)), position:'C' },
  ]);

  const completed = await collectRookies(now, request, { live:true, game:async path => path.startsWith('score/')
    ? { games:[scheduled(102, 'FINAL')] } : box(102, 'FINAL', 'BOS', [line(2, 'D', 2, 0), line(3, 'C', 0, 1)]) });
  expect(completed).not.toHaveProperty('updatedAt');
  await expect(collectRookies(now, request, { live:true, game:async path => path.startsWith('score/')
    ? { games:[scheduled(101, 'LIVE')] } : { id:101, gameState:'LIVE' } })).rejects.toThrow('Incomplete NHL box score 101');
  const count = calls.length;
  expect(await collectRookies(now, request, { live:true, game:async () => ({ games:[scheduled(103, 'FUT')] }) })).toBeNull();
  expect(calls).toHaveLength(count);
});

test('scheduled collector uses the Pacific evening window and catches up on an idle night', async () => {
  const { collectScheduledRookies } = await import('../scripts/nhl-rookies.mjs');
  const request = async () => ({ data:[], total:0 });
  for (const [time, through, scoreboard] of [
    ['2026-12-09T01:59:00Z', '2026-12-07', null], // 5:59 PM PST
    ['2026-12-09T02:00:00Z', '2026-12-07', 'score/2026-12-08'], // 6:00 PM PST, no games started
    ['2026-12-09T08:00:00Z', '2026-12-08', null], // Midnight PST
    ['2026-10-09T01:00:00Z', '2026-10-07', 'score/2026-10-08'], // 6:00 PM PDT
  ]) {
    const scoreboards = [];
    const data = await collectScheduledRookies(new Date(time), request, async path => {
      scoreboards.push(path);
      return { games:[] };
    });
    expect(data.through, time).toBe(through);
    expect(scoreboards, time).toEqual(scoreboard ? [scoreboard] : []);
  }
});

test('Sharks overview keeps Stenberg pinned, includes tied top ten, and survives a failed refresh', async ({ page }) => {
  let down = false;
  await mockOverview(page, '18', 'SJ', 'San Jose Sharks');
  await page.route(snapshotUrl, route => down ? route.fulfill({ status:503 }) : route.fulfill({ json:snapshot }));
  await page.goto('/?view=bayarea#/t/nhl/18');
  const panel = page.locator('.rookie-watch');
  const local = panel.getByRole('table', { name:'Local NHL rookie rankings' });
  await expect(local.getByRole('columnheader')).toHaveText(['Rookie', 'Goals', 'Assists', 'Points']);
  await expect(local.getByRole('rowheader')).toHaveText(['Ivar Stenberg LW SJS', 'Sharks Rookie SJS']);
  const stenberg = local.getByRole('row', { name:/Ivar Stenberg/ });
  await expect(stenberg.getByRole('cell')).toHaveText(['4T-12th · ↑2', '522nd · ↓1', '914th · —']);
  await expect(panel).toContainText('Through Nov 29 · Rank change vs Nov 28');
  await panel.getByText('League top 10').click();
  await expect(panel.getByRole('table', { name:'Points', exact:true }).getByRole('rowheader').first()).toHaveText('Trevor Connelly LW VGK');
  await page.setViewportSize({ width:390, height:844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  down = true;
  await page.reload();
  await expect(panel).toContainText('Last available · Through Nov 29');
  await expect(stenberg).toBeVisible();
});

test('Blackhawks overview shows the local rookies with a top-ten rank', async ({ page }) => {
  await mockOverview(page, '4', 'CHI', 'Chicago Blackhawks');
  await page.route(snapshotUrl, route => route.fulfill({ json:snapshot }));
  await page.goto('/?view=chicago#/t/nhl/4');
  const local = page.getByRole('table', { name:'Local NHL rookie rankings' });
  await expect(local.getByRole('rowheader')).toHaveText(['Roman Kantserov CHI', 'Anton Frondell CHI']);
  await expect(local.getByRole('row', { name:/Anton Frondell/ })).toContainText('T-8th · ↑3');
  await expect(local).not.toContainText('Chicago Depth');
});

test('an open team overview refreshes evening rookie ranks and keeps the newest snapshot', async ({ page }) => {
  const now = new Date('2026-11-30T03:17:00Z');
  let data = { ...snapshot, through:'2026-11-28', previousThrough:'2026-11-27' };
  let requests = 0;
  await mockOverview(page, '18', 'SJ', 'San Jose Sharks', now);
  await page.route(snapshotUrl, route => { requests++; return route.fulfill({ json:data }); });
  await page.goto('/?view=bayarea#/t/nhl/18');
  const panel = page.locator('.rookie-watch');
  const stenberg = panel.getByRole('table', { name:'Local NHL rookie rankings' }).getByRole('row', { name:/Ivar Stenberg/ });
  await expect(panel).toContainText('Through Nov 28');
  const live = { ...snapshot, updatedAt:now.toISOString(), players:[
    player(8486103, 'Ivar Stenberg', 'SJS', metric(4, 12), metric(7, 9, 13), metric(11, 10, 4)),
  ] };
  data = live;
  await page.clock.fastForward(5*60e3 + 1000);
  await expect(panel).toContainText(/Updated Nov 29, 7:17\s*PM PT · Rank change vs Nov 28/);
  await expect(stenberg.getByRole('cell').last()).toHaveText('1110th · ↑4');
  expect(requests).toBe(2);

  data = { ...live, updatedAt:new Date(+now - 60*60e3).toISOString(), players:snapshot.players };
  await page.reload();
  await expect(panel).toContainText(/Updated Nov 29, 7:17\s*PM PT/);
  await expect(stenberg.getByRole('cell').last()).toHaveText('1110th · ↑4');

  data = snapshot;
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(panel).toContainText('Through Nov 29 · Rank change vs Nov 28');
});

test('NHL Stats requests page in pages of at most 100 rows, the most the API accepts', async () => {
  const { requestStats } = await import('../scripts/nhl-rookies.mjs');
  const rows = Array.from({ length:101 }, (_, i) => ({ playerId:i + 1 }));
  const realFetch = globalThis.fetch;
  const starts = [];
  globalThis.fetch = async url => {
    const params = new URL(url).searchParams;
    const start = Number(params.get('start'));
    starts.push(start);
    if (params.get('limit') !== '1') expect(JSON.parse(params.get('sort'))).toEqual([{ property:'playerId', direction:'ASC' }]);
    expect(Number(params.get('limit'))).toBeLessThanOrEqual(100); // a larger page is rejected (PAGINATION)
    const size = Number(params.get('limit'));
    return { ok:true, json:async () => ({ data:rows.slice(start, start + size), total:rows.length }) };
  };
  try {
    const all = await requestStats('isRookie=1', { isGame:'false', limit:'500' });
    expect(all.total).toBe(101);
    expect(all.data.map(r => r.playerId)).toEqual(rows.map(r => r.playerId));
    expect(starts).toEqual([0, 100]);
    starts.length = 0;
    expect((await requestStats('playerId=1', { isGame:'true', limit:'1' })).data).toHaveLength(1);
    expect(starts).toEqual([0]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
