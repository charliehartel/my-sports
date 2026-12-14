// The team header line is the same on every tab: record and points, place, streak, last five
const { test, expect } = require('./helpers');

const stat = (name, value, displayValue = String(value)) => ({ name, value, displayValue });
const entry = (id, name, w, l, otl, streak) => ({ team:{ id, displayName:name, abbreviation:name.slice(0, 3).toUpperCase() },
  stats:[stat('gamesPlayed', w + l + otl), stat('wins', w), stat('losses', l), stat('otLosses', otl), stat('points', 2 * w + otl), stat('streak', 0, streak)] });
const game = (id, date, us, them, home, detail = 'Final') => ({ id, date, competitions:[{ status:{ type:{ completed:true, state:'post', shortDetail:detail, detail } },
  competitors:[{ homeAway:home ? 'home' : 'away', team:{ id:'18', abbreviation:'SJ', displayName:'San Jose Sharks' }, score:{ displayValue:String(us), value:us }, winner:us > them },
    { homeAway:home ? 'away' : 'home', team:{ id:'26', abbreviation:'LA', displayName:'Los Angeles Kings' }, score:{ displayValue:String(them), value:them }, winner:them > us }] }] });

test('team header: the same record, points, place, streak and last 5 on every tab', async ({ page }) => {
  const standings = { season:{ year:2027 }, children:[{ name:'Western Conference', children:[{ name:'Pacific Division', standings:{ entries:[
    entry('26', 'Los Angeles Kings', 20, 10, 3, 'W2'), entry('25', 'Anaheim Ducks', 18, 12, 3, 'W1'), entry('20', 'Seattle Kraken', 16, 14, 3, 'L1'),
    entry('18', 'San Jose Sharks', 15, 18, 3, 'L2')] } }] }] };
  const schedule = { team:{ id:'18', abbreviation:'SJ', displayName:'San Jose Sharks', recordSummary:'15-18-3', standingSummary:'4th in Pacific Division' }, season:{ year:2027 },
    events:[game('1', '2026-12-01T03:00Z', 4, 2, true), game('2', '2026-12-03T03:00Z', 2, 3, false, 'Final/OT'), game('3', '2026-12-05T03:00Z', 5, 1, true),
      game('4', '2026-12-08T03:00Z', 1, 3, false), game('5', '2026-12-10T03:00Z', 2, 4, true), game('6', '2026-12-12T03:00Z', 3, 6, false)] };
  await page.route(/sports\.core\.api\.espn\.com/, route => route.fulfill({ json:{} }));
  await page.route(/site\.api\.espn\.com/, route => {
    const url = route.request().url();
    if (/\/standings/.test(url)) return route.fulfill({ json:standings });
    if (/\/teams\/18\/schedule\?seasontype=2/.test(url)) return route.fulfill({ json:schedule });
    if (/\/teams\/18\/schedule/.test(url)) return route.fulfill({ json:{ ...schedule, events:[] } });
    return route.fulfill({ json:{ events:[], children:[] } });
  });
  const lines = {};
  for (const tab of ['schedule', 'standings']) {
    await page.goto(`/?view=bayarea#/t/nhl/18/${tab}`);
    await expect(page.locator('.team-hero .small')).toContainText('Last 5');
    lines[tab] = await page.locator('.team-hero .small').textContent();
  }
  // newest five: L, L, L, W, OTL (the oldest game drops off)
  expect(lines.schedule).toBe('15-18-3 · 33 PTS · 4th in Pacific · Lost 2 straight · Last 5: 1-3-1');
  expect(lines.standings).toBe(lines.schedule);
});

test('team header: standings that miss a finished game are asked for again, and a refresh asks too', async ({ page }) => {
  await page.clock.install({ time:new Date('2026-12-13T20:00:00Z') });
  let calls = 0;
  const events = [game('1', '2026-12-01T03:00Z', 4, 2, true), game('2', '2026-12-03T03:00Z', 2, 3, false, 'Final/OT'), game('3', '2026-12-05T03:00Z', 5, 1, true),
    game('4', '2026-12-08T03:00Z', 1, 3, false), game('5', '2026-12-10T03:00Z', 2, 4, true), game('6', '2026-12-12T03:00Z', 3, 6, false)];
  const schedule = { team:{ id:'18', abbreviation:'SJ', displayName:'San Jose Sharks', recordSummary:'2-3-1' }, season:{ year:2027 }, events };
  await page.route(/sports\.core\.api\.espn\.com/, route => route.fulfill({ json:{} }));
  await page.route(/site\.api\.espn\.com/, route => {
    const url = route.request().url();
    if (/\/standings/.test(url)) {
      calls++;
      // the first answer is from before the last game (5 played); later ones count it
      const sj = calls === 1 ? entry('18', 'San Jose Sharks', 2, 2, 1, 'W1') : entry('18', 'San Jose Sharks', 2, 3, 1, 'L1');
      return route.fulfill({ json:{ season:{ year:2027 }, children:[{ name:'Pacific Division', standings:{ entries:[sj] } }] } });
    }
    if (/\/teams\/18\/schedule\?seasontype=2/.test(url)) return route.fulfill({ json:schedule });
    if (/\/teams\/18\/schedule/.test(url)) return route.fulfill({ json:{ ...schedule, events:[] } });
    return route.fulfill({ json:{ events:[], children:[] } });
  });
  await page.goto('/?view=bayarea#/t/nhl/18/schedule');
  const line = page.locator('.team-hero .small');
  // first: the standings from before the last game; a minute later, ones that count it
  await expect(line).toHaveText('2-2-1 · 5 PTS · 1st in Pacific · Won last game · Last 5: 1-3-1');
  expect(calls).toBe(1);
  await page.clock.fastForward(61_000);
  await expect(line).toHaveText('2-3-1 · 5 PTS · 1st in Pacific · Lost last game · Last 5: 1-3-1');
  expect(calls).toBe(2);
  // caught up: no more minute checks
  await page.clock.fastForward(5 * 60_000);
  expect(calls).toBe(2);
  await page.getByRole('button', { name:'Refresh now' }).click();
  await expect.poll(() => calls).toBe(3);
});
