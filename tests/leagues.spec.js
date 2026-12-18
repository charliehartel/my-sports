// League rules (LEAGUES in config.js): what differs by league rather than by sport, starting with standings and
// playoff formats. The standings page and the team overview's playoff race both read them.
const { test, expect } = require('./helpers');

test.beforeEach(async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  await page.waitForFunction(() => typeof renderStandings === 'function');
});

test('every league has its rules, and each format is complete', async ({ page }) => {
  const r = await page.evaluate(() => ({
    missing:Object.keys(SPORT).filter(l => !LEAGUES[l]),
    problems:Object.entries(LEAGUES).flatMap(([l, x]) => [
      !['points', 'record'].includes(x.standing) && `${l}: standing`, !(x.rivalGap > 0) && `${l}: rivalGap`, !x.cols?.length && `${l}: cols`,
      x.playoffs?.wildCard && !x.playoffs.divisionCut && `${l}: a wild card needs division spots`,
      x.playoffs && !x.playoffs.wildCard && !x.playoffs.cuts?.length && `${l}: no cut lines`,
      ...(x.playoffs?.cuts || []).map(c => c.length !== 3 && `${l}: cut ${c[0]} needs a race label and a short label`),
    ].filter(Boolean)),
    lines:Object.fromEntries(Object.keys(LEAGUES).map(l => [l, ['conference', 'league'].map(s => playoffLines(l, s).map(([n, x]) => `${n} ${x}`).join(', ') || '-').join(' / ')])),
  }));
  expect(r.missing).toEqual([]);
  expect(r.problems).toEqual([]);
  // the standings page's cut lines, as they were before LEAGUES (plus the WNBA's full-league line)
  expect(r.lines).toEqual({
    nba:'6 Playoffs, 10 Play-in / -', wnba:'- / 8 Playoffs', nfl:'7 Playoffs / -', 'college-football':'- / -', mlb:'6 Playoffs / -',
    nhl:'2 Wild card / -', pwhl:'4 Playoffs / -', 'usa.1':'7 Playoffs, 9 Wild card / -', 'usa.nwsl':'8 Playoffs / -',
  });
});

test('WNBA: the full league table shows the 8-team playoff line', async ({ page }) => {
  const r = await page.evaluate(() => {
    let n = 0;
    const team = () => { const id = String(++n), w = 20 - n; return { team:{ id, abbreviation:'T' + id, displayName:'Team ' + id, shortDisplayName:'T' + id },
      stats:[{ name:'wins', value:w }, { name:'losses', value:n }, { name:'winPercent', value:w / 20 }, { name:'gamesPlayed', value:20 }] }; };
    const conf = name => { const entries = Array.from({ length:6 }, team); return { name, children:[{ name, standings:{ entries } }], standings:{ entries } }; };
    const stand = { name:'WNBA', children:[conf('Eastern Conference'), conf('Western Conference')] };
    const el = document.createElement('div');
    el.innerHTML = renderStandings({ league:'wnba', id:'1', stand, sview:'league', standCurrent:2027, standSeason:2027 });
    const rows = [...el.querySelectorAll('table.stand tbody tr')];
    return { cut:rows.findIndex(tr => tr.classList.contains('cut')) + 1, label:rows.find(tr => tr.classList.contains('cut'))?.dataset.cut, seeds:rows[0].querySelector('.seed')?.textContent, note:el.querySelector('.box .note')?.textContent };
  });
  expect(r).toEqual({ cut:8, label:'Playoffs', seeds:'1', note:'Line after 8th: playoffs cutoff. Order follows ESPN\'s playoff seeding when available.' });
});

// Standings and the playoff race ask LEAGUES; they don't name leagues
test('standings and the playoff race read league rules, not league names', () => {
  const fs = require('fs'), path = require('path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const body = (f, name) => { const src = read(f), i = src.search(new RegExp(`^(const ${name} =|function ${name}\\()`, 'm'));
    return i < 0 ? null : src.slice(i, src.indexOf('\n}\n', i) > 0 && /function/.test(src.slice(i, i + 20)) ? src.indexOf('\n}\n', i) : src.indexOf('\n', i)); };
  const checks = [/league === '/, /league !== '/, /\bfam\(/, /\bisHockey\(/, /\bisSoccer\(/, /STAND_COLS|PLAYOFF_LINES|CLINCH_BY/];
  const found = [];
  for (const [f, name] of [['team-overview.js', 'raceTables'], ['team-overview.js', 'raceGap'], ['team-overview.js', 'teamRace'], ['team-overview.js', 'pointsLeague'],
    ['standings.js', 'renderStandings'], ['standings.js', 'standTable'], ['standings.js', 'playoffLines'], ['standings.js', 'rankOrder'], ['standings.js', 'clinchText']]) {
    const b = body(f, name);
    if (b == null) found.push(`${name} missing`); else found.push(...checks.filter(re => re.test(b)).map(re => `${name}: ${re}`));
  }
  expect(found).toEqual([]);
});
