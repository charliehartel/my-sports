// Roster tab: photos, the sport's key stats, and a bio line (age, birthplace, college, draft, contract).
const { test, expect, ready } = require('./helpers');

test.describe('NBA roster', () => {
  test('Cavaliers: grouped cards with stats, bios, draft and contracts', async ({ page }) => {
    await page.goto('/#/t/nba/5/roster');
    await ready(page, '.rcard');
    await expect(page.locator('.tab[aria-selected="true"]')).toHaveText('Roster');
    const groups = await page.locator('section h2.sec').evaluateAll(hs => hs.map(h => h.childNodes[0].textContent.trim()));
    for (const g of groups) expect(['Guards', 'Forwards', 'Centers', 'Other']).toContain(g);
    const cards = page.locator('.rcard');
    expect(await cards.count()).toBeGreaterThanOrEqual(12);
    // every card has a photo or initials
    expect(await page.locator('.rcard .rphoto').count()).toBe(await cards.count());
    // most players: age and birthplace; the key stats line with points
    expect(await page.locator('.rfacts', { hasText: /Age \d+/ }).count()).toBeGreaterThanOrEqual(10);
    expect(await page.locator('.rfacts', { hasText: /From / }).count()).toBeGreaterThanOrEqual(10);
    expect(await page.locator('.rstats', { hasText: 'PTS' }).count()).toBeGreaterThanOrEqual(8);
    // draft details load after the first draw
    await expect(page.locator('.rload')).toHaveCount(0, { timeout: 60_000 });
    expect(await page.locator('.rdraft', { hasText: /Drafted \d{4} · Rd \d+, Pick \d+|Undrafted/ }).count()).toBeGreaterThanOrEqual(10);
    // NBA contracts: this season's salary and years left, for the players ESPN lists one for
    await expect(page.locator('.rcontract').first()).toHaveText(/^\$[\d.]+[MK] this season( · (final year|\d+ years left))?$/);
  });

  test('another NBA team has a Roster tab too', async ({ page }) => {
    await page.goto('/#/t/nba/18');
    await ready(page, '.team-hero');
    await expect(page.locator('.tab', { hasText: 'Roster' })).toHaveCount(1);
  });
});

test.describe('NFL roster', () => {
  test('Browns: position groups with position stat lines, status sections, draft and contracts', async ({ page }) => {
    await page.goto('/#/t/nfl/5/roster');
    await ready(page, '.rcard');
    const groups = await page.locator('section h2.sec').evaluateAll(hs => hs.map(h => h.childNodes[0].textContent.trim()));
    for (const g of ['Quarterbacks', 'Running backs', 'Wide receivers', 'Offensive line', 'Defensive backs']) expect(groups).toContain(g);
    // status groups (IR, suspended, practice squad) come after every position group
    const firstStatus = groups.findIndex(g => ['Injured reserve / out', 'Suspended', 'Practice squad'].includes(g));
    if (firstStatus >= 0) expect(groups.slice(firstStatus).every(g => ['Injured reserve / out', 'Suspended', 'Practice squad'].includes(g))).toBe(true);
    // position-specific stats: quarterbacks show passing, defensive backs show tackles
    const qbSection = page.locator('section', { has: page.locator('h2', { hasText: 'Quarterbacks' }) });
    const dbSection = page.locator('section', { has: page.locator('h2', { hasText: 'Defensive backs' }) });
    expect(await qbSection.locator('.rstats', { hasText: 'RTG' }).count()).toBeGreaterThanOrEqual(1);
    expect(await dbSection.locator('.rstats', { hasText: 'TKL' }).count()).toBeGreaterThanOrEqual(3);
    expect(await page.locator('.rcard').count()).toBeGreaterThanOrEqual(45);
    await expect(page.locator('.rload')).toHaveCount(0, { timeout: 90_000 });
    expect(await page.locator('.rdraft').count()).toBeGreaterThanOrEqual(40);
    expect(await page.locator('.rcontract').count()).toBeGreaterThanOrEqual(20);
  });
});

test('NHL roster: Sharks centers, wingers, defense and goalies, no contracts', async ({ page }) => {
  await page.goto('/?view=bayarea#/t/nhl/18/roster');
  await ready(page, '.rcard');
  const groups = await page.locator('section h2.sec').evaluateAll(hs => hs.map(h => h.childNodes[0].textContent.trim()));
  for (const g of ['Centers', 'Defense', 'Goalies']) expect(groups).toContain(g);
  const goalies = page.locator('section', { has: page.locator('h2', { hasText: 'Goalies' }) });
  expect(await goalies.locator('.rstats', { hasText: 'SV%' }).count()).toBeGreaterThanOrEqual(1);
  const centers = page.locator('section', { has: page.locator('h2', { hasText: 'Centers' }) });
  expect(await centers.locator('.rstats', { hasText: 'FO%' }).count()).toBeGreaterThanOrEqual(3);
  await expect(page.locator('.rload')).toHaveCount(0, { timeout: 60_000 });
  expect(await page.locator('.rdraft').count()).toBeGreaterThanOrEqual(15);
  await expect(page.locator('.rcontract')).toHaveCount(0);
  await expect(page.locator('.note')).toContainText("ESPN doesn't list contracts for this league.");
});

test('MLB roster: Guardians pitchers and position players, season named, no false Undrafted', async ({ page }) => {
  await page.goto('/#/t/mlb/5/roster');
  await ready(page, '.rcard');
  const groups = await page.locator('section h2.sec').evaluateAll(hs => hs.map(h => h.childNodes[0].textContent.trim()));
  for (const g of ['Starting pitchers', 'Relief pitchers', 'Catchers', 'Infielders', 'Outfielders']) expect(groups).toContain(g);
  const sp = page.locator('section', { has: page.locator('h2', { hasText: 'Starting pitchers' }) });
  expect(await sp.locator('.rstats', { hasText: 'ERA' }).count()).toBeGreaterThanOrEqual(3);
  const of = page.locator('section', { has: page.locator('h2', { hasText: 'Outfielders' }) });
  expect(await of.locator('.rstats', { hasText: 'OPS' }).count()).toBeGreaterThanOrEqual(2);
  await expect(page.locator('.note')).toContainText(/Stats are from the \d{4} regular season/);
  await expect(page.locator('.rload')).toHaveCount(0, { timeout: 60_000 });
  // ESPN's MLB draft records miss real picks, so a missing one is never shown as "Undrafted"
  await expect(page.locator('.rdraft', { hasText: 'Undrafted' })).toHaveCount(0);
  expect(await page.locator('.rdraft', { hasText: 'Drafted' }).count()).toBeGreaterThanOrEqual(8);
});

test('WNBA roster: Valkyries with the NBA layout and no contracts', async ({ page }) => {
  await page.goto('/?view=bayarea#/t/wnba/129689/roster');
  await ready(page, '.rcard');
  await expect(page.locator('.tab[aria-selected="true"]')).toHaveText('Roster');
  const groups = await page.locator('section h2.sec').evaluateAll(hs => hs.map(h => h.childNodes[0].textContent.trim()));
  for (const g of groups) expect(['Guards', 'Forwards', 'Centers', 'Other']).toContain(g);
  expect(await page.locator('.rcard').count()).toBeGreaterThanOrEqual(8);
  expect(await page.locator('.rstats', { hasText: 'PTS' }).count()).toBeGreaterThanOrEqual(5);
  await expect(page.locator('.note')).toContainText(/Stats are from the \d{4} regular season/);
  await expect(page.locator('.rcontract')).toHaveCount(0);
  await expect(page.locator('.rload')).toHaveCount(0, { timeout: 60_000 });
  await expect(page.locator('.rdraft', { hasText: 'Undrafted' })).toHaveCount(0);
});

test('college football roster: Stanford with class years and no draft, contract or college line', async ({ page }) => {
  await page.goto('/?view=bayarea#/t/college-football/24/roster');
  await ready(page, '.rcard');
  const groups = await page.locator('section h2.sec').evaluateAll(hs => hs.map(h => h.childNodes[0].textContent.trim()));
  for (const g of ['Quarterbacks', 'Wide receivers', 'Defensive backs']) expect(groups).toContain(g);
  expect(await page.locator('.rfacts', { hasText: /^(Freshman|Sophomore|Junior|Senior|Graduate)/ }).count()).toBeGreaterThanOrEqual(20);
  // the quarterback with the most passing yards is listed even when ESPN's 100-player roster leaves him out
  const qbs = page.locator('section', { has: page.locator('h2', { hasText: 'Quarterbacks' }) });
  const yards = (await qbs.locator('.rstats').first().textContent()).match(/([\d,]+) YDS/)?.[1].replace(/,/g, '');
  expect(Number(yards)).toBeGreaterThan(500);
  expect(await page.locator('.rfacts', { hasText: 'Stanford' }).count()).toBe(0);
  await expect(page.locator('.rdraft')).toHaveCount(0);
  await expect(page.locator('.rload')).toHaveCount(0);
  await expect(page.locator('.rcontract')).toHaveCount(0);
  await expect(page.locator('.note')).not.toContainText('contracts');
});

test('soccer roster: Earthquakes by position with per-player stats and nationality', async ({ page }) => {
  await page.goto('/?view=bayarea#/t/usa.1/191/roster');
  await ready(page, '.rcard');
  const groups = await page.locator('section h2.sec').evaluateAll(hs => hs.map(h => h.childNodes[0].textContent.trim()));
  expect(groups).toEqual(expect.arrayContaining(['Goalkeepers', 'Defenders', 'Midfielders', 'Forwards']));
  await expect(page.locator('.rload')).toHaveCount(0, { timeout: 60_000 });
  expect(await page.locator('.rstats', { hasText: 'APP' }).count()).toBeGreaterThanOrEqual(15);
  const gk = page.locator('section', { has: page.locator('h2', { hasText: 'Goalkeepers' }) });
  expect(await gk.locator('.rstats', { hasText: 'SV' }).count()).toBeGreaterThanOrEqual(1);
  expect(await page.locator('.rfacts', { hasText: /Age \d+ · \w/ }).count()).toBeGreaterThanOrEqual(15);
  await expect(page.locator('.rdraft')).toHaveCount(0);
  await expect(page.locator('.note')).toContainText(/Stats are from the \d{4} regular season/);
});

test('roster stat keys can name the stat group, and status groups are kept', async ({ page }) => {
  await page.route(/site\.api\.espn\.com/, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"events":[]}' }));
  await page.goto('/#/');
  await page.waitForFunction(() => typeof rosterStatIndex === 'function');
  const r = await page.evaluate(() => ({
    idx: rosterStatIndex({ results: [{ leaders: [{ athlete: { id: 9 }, statistics: [
      { name: 'passing', stats: [{ name: 'interceptions', value: 4, displayValue: '4' }] },
      { name: 'defensiveInterceptions', stats: [{ name: 'interceptions', value: 1, displayValue: '1' }] }] }] }] })['9'],
    statuses: normalizeRoster('nfl', { athletes: [{ position: 'offense', items: [{ id: 1, displayName: 'A' }] },
      { position: 'injuredReserveOrOut', items: [{ id: 2, displayName: 'B' }] }, { position: 'practiceSquad', items: [{ id: 3, displayName: 'C' }] }] })
      .map(p => p.listStatus),
  }));
  expect(r.idx['passing.interceptions'].value).toBe(4);
  expect(r.idx['defensiveInterceptions.interceptions'].value).toBe(1);
  expect(r.statuses).toEqual(['', 'Injured reserve / out', 'Practice squad']);
});

test('a failed roster refresh keeps the last good roster and says ESPN is delayed', async ({ page }) => {
  await page.goto('/#/t/nba/5/roster');
  await ready(page, '.rcard');
  const before = await page.locator('.rcard').count();
  // age the saved roster past its refresh time, then have ESPN fail
  await page.evaluate(() => { for (const c of [rosterCache, rosterStatsCache]) for (const e of c.values()) e.at -= 7 * H; });
  await page.route(/\/teams\/5\/(roster|athletes\/statistics)/, r => r.fulfill({ status: 503, body: '' }));
  await page.locator('.tab', { hasText: 'Schedule' }).click();
  await ready(page, '.srow');
  await page.locator('.tab', { hasText: 'Roster' }).click();
  await ready(page, '.rcard');
  await expect(page.locator('.rcard')).toHaveCount(before);
  await expect(page.locator('#updated')).toHaveText('ESPN updates delayed');
});

test('roster formatting and data shaping', async ({ page }) => {
  await page.route(/site\.api\.espn\.com/, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"events":[]}' }));
  await page.goto('/#/');
  await page.waitForFunction(() => typeof normalizeRoster === 'function');
  const r = await page.evaluate(() => {
    const data = { athletes: [
      { id: 1, displayName: 'Jarrett Allen', jersey: '31', position: { abbreviation: 'C' }, age: 28, headshot: { href: 'https://a.espncdn.com/x.png' },
        birthPlace: { city: 'Round Rock', state: 'TX', country: 'USA' }, college: { shortName: 'Texas' },
        contract: { salary: 28000000, yearsRemaining: 3, active: true, season: { year: 2027 } } },
      { id: 2, displayName: 'Mario Hezonja', position: { abbreviation: 'F' }, age: 31, birthPlace: { city: 'Dubrovnik', country: 'Croatia' } },
    ] };
    const [a, b] = normalizeRoster('nba', data);
    return {
      a, b,
      grouped: normalizeRoster('nba', { athletes: [{ position: 'offense', items: [{ id: 7, displayName: 'QB One' }] }] }).map(p => p.id),
      money: [fmtMoney(28000000), fmtMoney(3660000), fmtMoney(950000), fmtMoney(0)],
      contracts: [fmtContract({ salary: 42300000, years: 1 }), fmtContract({ salary: 50100000, years: 2 }), fmtContract(null)],
      drafts: [fmtDraft({ year: 2017, round: 1, pick: 13, team: 'DEN' }), fmtDraft({ undrafted: true }), fmtDraft(null)],
      stats: rosterStatIndex({ results: [{ leaders: [{ athlete: { id: 1 }, statistics: [{ stats: [{ name: 'avgPoints', value: 12.6, displayValue: '12.6' }] }] }] }] }),
    };
  });
  expect(r.a).toMatchObject({ id: '1', name: 'Jarrett Allen', jersey: '31', pos: 'C', age: 28, birthplace: 'Round Rock, TX', college: 'Texas',
    contract: { salary: 28000000, years: 3 } });
  expect(r.b).toMatchObject({ birthplace: 'Dubrovnik, Croatia', college: '', contract: null, photo: '' });
  expect(r.grouped).toEqual(['7']);
  expect(r.money).toEqual(['$28M', '$3.66M', '$950K', '']);
  expect(r.contracts).toEqual(['$42.3M this season · final year', '$50.1M this season · 2 years left', '']);
  expect(r.drafts).toEqual(['Drafted 2017 · Rd 1, Pick 13 by DEN', 'Undrafted', '']);
  expect(r.stats).toEqual({ '1': { avgPoints: { value: 12.6, display: '12.6' } } });
});
