const { test, expect } = require('@playwright/test');

// The AFC on Dec 21, 2026, with the Patriots at the Chiefs still to finish
const ESPN = /^https:\/\/(?:site|site\.web|sports\.core)\.api\.espn\.com\//;
const NOW = new Date('2026-12-22T04:13:00Z');
const DIVISIONS = {
  'AFC East':[['2','Bills','12-2','7-2',1], ['17','Patriots','7-6','7-1',8], ['20','Jets','5-9','3-6',11], ['15','Dolphins','1-13','0-9',16]],
  'AFC North':[['4','Bengals','9-5','6-3',4], ['23','Steelers','8-5-1','5-4',6], ['5','Browns','8-6','5-4',7], ['33','Ravens','4-9-1','3-6',12]],
  'AFC South':[['30','Jaguars','10-4','7-2',3], ['34','Texans','5-9','3-6',9], ['11','Colts','4-10','3-6',13], ['10','Titans','3-11','2-7',14]],
  'AFC West':[['7','Broncos','11-3','6-3',2], ['12','Chiefs','9-4','6-3',5], ['13','Raiders','5-9','4-5',10], ['24','Chargers','2-12','1-8',15]],
};
const names = Object.fromEntries(Object.values(DIVISIONS).flat().map(([id, name]) => [id, name]));
const team = id => ({ id, abbreviation:(names[id] || id).slice(0, 3).toUpperCase(), shortDisplayName:names[id] || id, displayName:names[id] || id });
const standings = (edit = {}) => ({ season:{ year:2026 }, children:[{ name:'American Football Conference',
  children:Object.entries(DIVISIONS).map(([name, rows]) => ({ name, standings:{ entries:rows.map(([id, , record, conf, seed]) => {
    const [w, l, t = 0] = (edit[id]?.record || record).split('-').map(Number);
    return { team:team(id), stats:[
      ...Object.entries({ wins:w, losses:l, ties:t, winPercent:(w + t / 2) / (w + l + t), playoffSeed:seed }).map(([name, value]) => ({ name, value })),
      { name:'vs. Conf.', summary:edit[id]?.conf || conf }, { name:'vs. Div.', summary:'2-2' }] };
  }) } })) }] });
const finals = (id, results) => results.map(([opp, a, b], i) => {
  const date = new Date(Date.UTC(2026, 8, 13 + 7*i, 17)).toISOString();
  return { id:`${id}-${i}`, date, season:{ year:2026 }, seasonType:{ type:2 }, competitions:[{ date,
    status:{ type:{ state:'post', completed:true, name:'STATUS_FINAL' } },
    competitors:[{ team:team(id), homeAway:'home', score:{ value:a, displayValue:String(a) }, winner:a > b },
      { team:team(opp), homeAway:'away', score:{ value:b, displayValue:String(b) }, winner:b > a }] }] };
});
const SCHEDULES = {
  5:[['30',10,34],['27',23,19],['29',21,18],['23',27,24],['20',12,17],['33',13,10],['10',27,24],['23',6,27],['18',22,23],['34',27,24],['13',13,16],['4',27,10],['1',27,13],['19',13,21]],
  17:[['26',10,13],['23',20,3],['30',6,35],['2',29,26],['13',45,17],['20',26,19],['3',24,30],['15',24,19],['9',27,45],['8',10,35],['24',35,10],['2',26,24],['16',9,10]],
  12:[['7',31,10],['11',33,30],['15',24,10],['13',30,27],['24',22,6],['26',3,20],['7',24,28],['20',35,12],['1',35,13],['22',34,7],['2',10,13],['14',17,10],['4',20,30]],
};
const matchup = (state = 'in', scores = [16, 20]) => ({ id:'900', date:'2026-12-22T01:15:00Z', season:{ year:2026, type:2, slug:'regular-season' },
  competitions:[{ date:'2026-12-22T01:15:00Z', status:{ type:{ state, completed:state === 'post', name:state === 'post' ? 'STATUS_FINAL' : 'STATUS_IN_PROGRESS',
    shortDetail:state === 'post' ? 'Final' : '0:51 - 4th' }, period:4 },
    competitors:['17', '12'].map((id, i) => ({ id, team:team(id), homeAway:i ? 'home' : 'away', score:String(scores[i]),
      winner:state === 'post' && scores[i] > scores[1 - i] })) }] });

async function serve(page, { table = standings(), schedules = SCHEDULES, game = () => matchup() } = {}){
  const requested = [];
  await page.clock.install({ time:NOW });
  await page.route(ESPN, route => route.fulfill({ json:{ events:[] } }));
  await page.route('https://a.espncdn.com/**', route => route.abort());
  await page.route(/raw\.githubusercontent\.com\//, route => route.fulfill({ json:{ items:[], sources:[] } }));
  await page.route(/\/nfl\/scoreboard/, route => route.fulfill({ json:{ season:{ year:2026, type:2 }, events:[game()] } }));
  await page.route(/\/nfl\/standings\?/, route => route.fulfill({ json:table }));
  await page.route(/\/nfl\/summary\?event=900/, route => route.fulfill({ json:{ header:{ season:game().season, competitions:game().competitions } } }));
  await page.route(/\/nfl\/teams\/\w+\/schedule\?seasontype=2/, route => {
    const id = route.request().url().match(/teams\/(\w+)/)[1].replace('cle', '5');
    requested.push(id);
    return schedules[id] ? route.fulfill({ json:{ team:team(id), season:{ year:2026 }, events:finals(id, schedules[id]) } })
      : route.fulfill({ status:500, json:{} });
  });
  return requested;
}
const WHY = 'A win by the Patriots would tie them with the Browns at 8-6, and they\'d hold the tiebreaker on conference record (8-1 to 5-4). '
  + 'The Browns would be 7th in the conference if the Chiefs win, 8th if the Patriots win.';

test('two rivals: the game page roots against the team that would pass the Browns on a tiebreaker', async ({ page }) => {
  const requested = await serve(page);
  await page.goto('/#/g/nfl/900');
  const box = page.locator('.fan-rooting');
  await expect(box.getByRole('heading', { name:'Root for the Chiefs' })).toBeVisible();
  await expect(box).toContainText(WHY);
  await expect(box.locator('tbody th')).toHaveText(['Chiefs Rival', 'Steelers', 'Browns Your team', 'Patriots Rival']);
  expect(requested).not.toContain('2'); // only the tied teams' schedules
});

test('two rivals: a Home card and the Browns page show the same pick, and the final keeps it', async ({ page }) => {
  let game = matchup();
  await serve(page, { game:() => game });
  await page.goto('/#/changelog');
  await page.waitForFunction(() => typeof fillCardStandings === 'function');
  // Home shows a game like this only where one of its teams is in the region being browsed, so draw the card's pick directly
  const pill = await page.evaluate(e => new Promise(resolve => {
    const g = norm(e, { league:'nfl' });
    fillCardStandings([g], { active:() => true, redraw:() => resolve(homeRootingPill(g)) });
  }), matchup());
  expect(pill).toContain('Root for the Chiefs · Browns race');
  await page.goto('/#/t/nfl/5');
  const card = page.locator('.race-card');
  await expect(card.getByRole('heading', { name:'Root for the Chiefs' })).toBeVisible();
  await expect(card).toContainText(WHY);
  game = matchup('post');
  await page.goto('/#/g/nfl/900');
  await page.reload();
  await expect(page.locator('.fan-rooting h2')).toHaveText('Helpful final');
});

test('two rivals: no pick while a tie can’t be settled', async ({ page }) => {
  await serve(page, { schedules:{} });
  await page.goto('/#/g/nfl/900');
  await expect(page.locator('.fan-rooting h2')).toHaveText('No clear rooting pick');
});

test('tiebreakers follow the NFL’s order', async ({ page }) => {
  await serve(page);
  await page.goto('/#/changelog');
  await page.waitForFunction(() => typeof tiebreakPick === 'function');
  const seeds = (table, schedules) => page.evaluate(({ table, schedules }) => {
    for (const [id, events] of Object.entries(schedules)) teamSchedules.set(scheduleUrl('nfl', id), { at:Date.now(), value:{ season:{ year:2026 }, events } });
    const run = (winner, loser) => tiebreakSeed('nfl', 2026, table, '5', '900', winner, loser, new Set());
    return { patriots:run('17', '12'), chiefs:run('12', '17') };
  }, { table, schedules:Object.fromEntries(Object.entries({ ...SCHEDULES, ...schedules }).map(([id, r]) => [id, finals(id, r)])) });

  // Head-to-head comes before conference record
  const beatPatriots = await seeds(standings(), { 5:[...SCHEDULES[5], ['17',20,10]], 17:[...SCHEDULES[17], ['5',10,20]] });
  expect([beatPatriots.patriots.seed, beatPatriots.chiefs.seed]).toEqual([7, 7]);

  // Level on conference record: common games (Steelers twice, Jaguars, Jets, Raiders: Browns 1-4, Patriots 3-1)
  const common = await seeds(standings({ 17:{ conf:'4-4' }, 5:{ conf:'5-4' } }), {});
  expect(common.patriots).toEqual({ seed:8, tie:{ record:'8-6', by:'record in common games', detail:'' } });

  // Three tied at 8-6 (Texans too): nobody swept, so conference record puts the Patriots, then the Browns by head-to-head
  const texans = await seeds(standings({ 34:{ record:'8-6', conf:'5-4' } }), { 34:[['5',24,27]] });
  expect(texans.chiefs.seed).toBe(7);
  expect(texans.patriots.seed).toBe(8);

  // Tied in the division with the Steelers: the division record is level, so common games decide, before conference record
  const division = await seeds(standings({ 23:{ record:'8-6', conf:'9-0' } }), { 23:[['17',3,20],['5',24,27],['5',27,6],['33',10,30]] });
  expect(division.chiefs.seed).toBe(6);
});
