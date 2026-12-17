// Sport adapters (js/sports.js): what differs by sport lives in one object per sport, and game-page features look it up.
const { test, expect } = require('./helpers');

test('every league has an adapter with every method', async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  const r = await page.evaluate(() => {
    const methods = ['game', 'playsTab', 'scoringSummary', 'lastPlays', 'playRow', 'playIds', 'breakStop'];
    return { leagues:Object.keys(SPORT).map(l => `${l}:${sportOf(l)?.key}`),
      missing:Object.values(SPORT_ADAPTERS).flatMap(a => methods.filter(m => typeof a[m] !== 'function').map(m => `${a.key}.${m}`)),
      none:sportOf('xfl') };
  });
  expect(r.leagues).toEqual(['nba:basketball', 'wnba:basketball', 'nfl:football', 'college-football:football', 'mlb:baseball', 'nhl:hockey', 'pwhl:hockey', 'usa.1:soccer', 'usa.nwsl:soccer']);
  expect(r.missing).toEqual([]);
  expect(r.none).toBeNull();
});

// The shared game-page code asks the adapter; it doesn't check the league itself
test('play features dispatch through the sport adapter, not league checks', () => {
  const fs = require('fs'), path = require('path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const body = (f, name) => { const src = read(f), i = src.search(new RegExp(`^function ${name}\\(`, 'm'));
    return i < 0 ? null : src.slice(i, src.indexOf('\n}\n', i)); };
  const checks = [/\bfam\(/, /\bisHockey\(/, /\bisSoccer\(/, /league === '/, /\bfootballGame\(|\bbasketballGame\(|\bhockeyGame\(|\bsoccerGame\(|\bbaseballGame\(/];
  const found = [];
  for (const [f, name] of [['game-tabs.js', 'renderPlays'], ['game-tabs.js', 'scoringSummary'],
    ['gamecast.js', 'lastPlays'], ['gamecast.js', 'recentPlays'], ['game.js', 'playIds'], ['game.js', 'breakInfo']]) {
    const b = body(f, name);
    if (b == null) found.push(`${name} missing`); else found.push(...checks.filter(re => re.test(b)).map(re => `${name}: ${re}`));
  }
  expect(found).toEqual([]);
});
