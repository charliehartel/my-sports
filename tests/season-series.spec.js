const { test, expect } = require('@playwright/test');

const GS = { id:'9', abbreviation:'GS', displayName:'Golden State Warriors' };
const NO = { id:'3', abbreviation:'NO', displayName:'New Orleans Pelicans' };
const GAME = '401937106';
const PRE = { name:'STATUS_SCHEDULED', state:'pre', completed:false };
const FINAL = { name:'STATUS_FINAL', state:'post', completed:true };
const comp = (id, date, home, away, statusType, homeScore, awayScore) => ({
  id, date, statusType,
  competitors:[{ homeAway:'home', team:home, score:homeScore }, { homeAway:'away', team:away, score:awayScore }],
});

test('season series names the local team’s wins and losses and uses the current game status', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-07T21:00:00Z'));
  await page.route(/^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//, route => route.fulfill({ json:{ events:[], results:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  const current = comp(GAME, '2026-12-08T01:00:00Z', NO, GS, PRE, '0', '0');
  const win = comp('401909959', '2026-11-10T01:00:00Z', GS, NO, FINAL, '138', '87');
  const loss = comp('401910000', '2026-11-17T01:00:00Z', NO, GS, FINAL, '115', '94');
  const upcoming = comp('401910593', '2027-02-18T03:00:00Z', GS, NO, PRE, '0', '0');
  const canceled = comp('40', '2026-11-04T01:00:00Z', NO, GS,
    { name:'STATUS_CANCELED', state:'post', completed:true, description:'Canceled' }, '0', '0');
  let status = PRE;
  await page.route(/\/nba\/summary\?event=401937106$/, route => route.fulfill({ json:{
    header:{ season:{ year:2027, type:2 }, competitions:[{
      ...current, status:{ type:status },
      competitors:[{ ...current.competitors[0], score:'98' }, { ...current.competitors[1], score:{ value:105 } }],
    }] },
    seasonseries:[{ type:'season', summary:'Series tied 1-1', totalCompetitions:4,
      events:[win, loss, current, upcoming, canceled] }],
  } }));

  await page.goto('/?view=bayarea#/g/nba/' + GAME);
  const card = page.locator('.panel .box', { has:page.getByRole('heading', { name:/^Season series/ }) });
  const rows = card.locator('li');
  await expect(rows.locator('.tagx')).toHaveText(['GS win', 'GS loss', 'This game', 'Upcoming', 'Canceled']);
  await expect(rows.nth(0).locator('.tagx')).toHaveClass('tagx ok');
  await expect(rows.nth(1).locator('.tagx')).toHaveClass('tagx out');
  await expect(rows.nth(0).locator('a')).toHaveAttribute('href', '#/g/nba/401909959');

  await page.getByLabel('Settings', { exact:true }).click();
  await page.locator('#bias').click();
  await expect(rows.locator('.tagx')).toHaveText(['GS wins', 'NO wins', 'This game', 'Upcoming', 'Canceled']);
  await page.locator('#bias').click();
  await page.getByLabel('Settings', { exact:true }).click();

  status = { state:'in', name:'STATUS_IN_PROGRESS' };
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(page.getByRole('tab', { name:'Pregame' })).toBeVisible();
  await expect(rows.nth(2).locator('.tagx')).toHaveText(['This game']);

  status = FINAL;
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect(rows.nth(2).locator('.tagx')).toHaveText(['GS win', 'This game']);
  await expect(rows.nth(2).locator('.nm')).toHaveText('GS 105 – NO 98');
});

test('series badges use an official shootout winner and preserve ties', async ({ page }) => {
  await page.route('https://site.api.espn.com/**', route => route.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/');
  const results = await page.evaluate(() => {
    const a = { team:{ id:'18', abbreviation:'SJ' }, score:'2' }, h = { team:{ id:'12', abbreviation:'NYI' }, score:'2' };
    const badge = (league, away, home) => {
      const content = document.createElement('div');
      content.innerHTML = seriesResult(league, away, home);
      return content.textContent;
    };
    return [
      badge('nhl', a, { ...h, winner:true }),
      badge('nfl', a, h),
      badge('usa.1', a, h),
    ];
  });
  expect(results).toEqual(['SJ loss', 'Tie', 'Draw']);
});
