// Sport adapters (js/sports.js): what differs by sport lives in one object per sport, and game-page features look it up.
const { test, expect } = require('./helpers');

test('every league has an adapter with every method', async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  const r = await page.evaluate(() => {
    const methods = ['game', 'playsTab', 'scoringSummary', 'lastPlays', 'playRow', 'playIds', 'breakStop', 'gamecastLive', 'gamecastCharts', 'gamecastEnd', 'gamecastEmpty', 'summaryTop', 'summaryEnd'];
    return { leagues:Object.keys(SPORT).map(l => `${l}:${sportOf(l)?.key}`),
      missing:Object.values(SPORT_ADAPTERS).flatMap(a => methods.filter(m => typeof a[m] !== 'function').map(m => `${a.key}.${m}`)),
      none:sportOf('xfl'), boxLabels:Object.keys(SPORT).map(l => sportOrDefaults(l).boxLabel), defaults:sportOrDefaults('xfl') === SPORT_DEFAULTS,
      keyStats:Object.values(SPORT_ADAPTERS).filter(a => a.keyStats).map(a => a.key) };
  });
  expect(r.leagues).toEqual(['nba:basketball', 'wnba:basketball', 'nfl:football', 'college-football:football', 'mlb:baseball', 'nhl:hockey', 'pwhl:hockey', 'usa.1:soccer', 'usa.nwsl:soccer']);
  expect(r.missing).toEqual([]);
  expect(r.none).toBeNull();
  expect(r.defaults).toBe(true);
  expect(r.boxLabels).toEqual(['Box Score', 'Box Score', 'Box Score', 'Box Score', 'Box Score', 'Box Score', 'Box Score', 'Lineups', 'Lineups']);
  expect(r.keyStats).toEqual(['football', 'basketball', 'hockey']);
});

// The shared game-page code asks the adapter; it doesn't check the league itself
test('play features, Gamecast and Summary dispatch through the sport adapter, not league checks', () => {
  const fs = require('fs'), path = require('path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const body = (f, name) => { const src = read(f), i = src.search(new RegExp(`^function ${name}\\(`, 'm'));
    return i < 0 ? null : src.slice(i, src.indexOf('\n}\n', i)); };
  const checks = [/\bfam\(/, /\bisHockey\(/, /\bisSoccer\(/, /league === '/, /\bpxFamily\(/, /\bfootballGame\(|\bbasketballGame\(|\bhockeyGame\(|\bsoccerGame\(|\bbaseballGame\(/];
  const found = [];
  for (const [f, name] of [['game-tabs.js', 'renderPlays'], ['game-tabs.js', 'scoringSummary'],
    ['gamecast.js', 'lastPlays'], ['gamecast.js', 'recentPlays'], ['game.js', 'playIds'], ['game.js', 'breakInfo'],
    ['gamecast.js', 'renderGamecast'], ['gamecast.js', 'quickCompare'], ['game-tabs.js', 'renderSummary'], ['game.js', 'tabList']]) {
    const b = body(f, name);
    if (b == null) found.push(`${name} missing`); else found.push(...checks.filter(re => re.test(b)).map(re => `${name}: ${re}`));
  }
  expect(found).toEqual([]);
});
