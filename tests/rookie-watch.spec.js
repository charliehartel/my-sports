const { test, expect } = require('@playwright/test');

const NOW = new Date('2026-11-30T17:00:00Z');
const snapshotUrl = '**/nhl-rookie-data/rookies.json';
const metric = (total, rank, movement = 0, tied = false) => ({ total, rank, movement, tied });
const player = (id, name, team, goals, assists, points) => ({ id, name, team, stats:{ goals, assists, points } });
const snapshot = { season:20262027, through:'2026-11-29', previousThrough:'2026-11-28', players:[
  player(8486103, 'Ivar Stenberg', 'SJS', metric(4, 12, 2, true), metric(5, 22, -1), metric(9, 14)),
  player(2, 'Sharks Rookie', 'SJS', metric(3, 20), metric(8, 10, 1, true), metric(11, 12)),
  player(3, 'Roman Kantserov', 'CHI', metric(15, 1), metric(5, 22, 0, true), metric(20, 2)),
  player(4, 'Anton Frondell', 'CHI', metric(4, 12, 0, true), metric(8, 10, 1, true), metric(12, 8, 3, true)),
  player(5, 'Chicago Depth', 'CHI', metric(3, 20), metric(4, 26), metric(7, 27)),
  player(6, 'Trevor Connelly', 'VGK', metric(12, 2), metric(9, 8), metric(21, 1)),
] };

async function mockOverview(page, id, abbr, name){
  await page.clock.install({ time:NOW });
  await page.route(/^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//, route =>
    route.fulfill({ json:{ events:[], results:[], children:[] } }));
  await page.route(new RegExp(`/teams/${id}/schedule(?:\\?|$)`), route =>
    route.fulfill({ json:{ team:{ id, abbreviation:abbr, displayName:name }, season:{ year:2027 }, events:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route('**/news-data/news.json', route => route.fulfill({ json:{ items:[], sources:[] } }));
}

test('collector uses consecutive Pacific game dates and league-wide competition ranks', async () => {
  const { collectRookies } = await import('../scripts/nhl-rookies.mjs');
  const row = (playerId, teamAbbrevs, goals, assists) => ({
    playerId, skaterFullName:`Player ${playerId}`, teamAbbrevs, goals, assists, points:goals + assists,
  });
  const current = [row(1,'SJS',9,8), row(2,'CHI',10,7), row(3,'DET,CHI',9,11), row(4,'VGK',2,4)];
  const prior = [row(1,'SJS',8,7), row(2,'CHI',10,7), row(3,'DET',7,10)];
  const requests = [];
  const request = async (query, options) => {
    requests.push({ query, options });
    if (options.isGame === 'true') return { data:[{ teamAbbrev:'CHI' }], total:4 };
    const data = query.includes('"2026-11-28"') ? current : prior;
    return { data, total:data.length };
  };
  const result = await collectRookies(new Date('2026-11-30T06:00:00Z'), request);
  expect(result).toMatchObject({ season:20262027, through:'2026-11-28', previousThrough:'2026-11-27' });
  expect(requests.map(r => r.query)).toEqual([
    'seasonId=20262027 and gameTypeId=2 and isRookie=1 and gameDate<="2026-11-28"',
    'seasonId=20262027 and gameTypeId=2 and isRookie=1 and gameDate<="2026-11-27"',
    'seasonId=20262027 and gameTypeId=2 and isRookie=1 and gameDate<="2026-11-28" and playerId=3',
  ]);
  const rookies = Object.fromEntries(result.players.map(p => [p.id, p]));
  expect(rookies[1].stats.points).toEqual(metric(17, 2, 1, true));
  expect(rookies[1].stats.goals).toEqual(metric(9, 2, 0, true));
  expect(rookies[3].team).toBe('CHI');
  expect(rookies[4].stats.goals).toEqual(metric(2, 4, null));
  await expect(collectRookies(NOW, async () => ({ data:current, total:current.length + 1 })))
    .rejects.toThrow('Incomplete NHL rookie standings');
});

test('Sharks overview keeps Stenberg pinned, includes tied top ten, and survives a failed refresh', async ({ page }) => {
  let down = false;
  await mockOverview(page, '18', 'SJ', 'San Jose Sharks');
  await page.route(snapshotUrl, route => down ? route.fulfill({ status:503 }) : route.fulfill({ json:snapshot }));
  await page.goto('/?view=bayarea#/t/nhl/18');
  const panel = page.locator('.rookie-watch');
  const local = panel.getByRole('table', { name:'Local NHL rookie rankings' });
  await expect(local.getByRole('columnheader')).toHaveText(['Rookie', 'Goals', 'Assists', 'Points']);
  await expect(local.getByRole('rowheader')).toHaveText(['Ivar Stenberg', 'Sharks Rookie']);
  const stenberg = local.getByRole('row', { name:/Ivar Stenberg/ });
  await expect(stenberg.getByRole('cell')).toHaveText(['4T-12th · ↑2', '522nd · ↓1', '914th · —']);
  await expect(panel).toContainText('Through Nov 29 · Rank change vs Nov 28');
  await panel.getByText('League top 10').click();
  await expect(panel.getByRole('table', { name:'Points', exact:true }).getByRole('rowheader').first()).toHaveText('Trevor Connelly');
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
  await expect(local.getByRole('rowheader')).toHaveText(['Roman Kantserov', 'Anton Frondell']);
  await expect(local.getByRole('row', { name:/Anton Frondell/ })).toContainText('T-8th · ↑3');
  await expect(local).not.toContainText('Chicago Depth');
});
