// Sport adapters (js/sports.js): what differs by sport lives in one object per sport, and game-page features look it up.
const { test, expect } = require('./helpers');

test('every league has an adapter with every method', async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  const r = await page.evaluate(() => {
    const methods = ['game', 'playsTab', 'scoringSummary', 'lastPlays', 'playRow', 'playIds', 'breakStop', 'gamecastLive', 'gamecastCharts', 'gamecastEnd', 'gamecastEmpty', 'summaryTop', 'summaryEnd',
      'preview', 'previewTeamStats', 'insightPlayers', 'loadExtras', 'loadPreview', 'finalNote', 'streakCandidates', 'streakRows', 'playerStreaks', 'teamTiles', 'periodLabel'];
    return { leagues:Object.keys(SPORT).map(l => `${l}:${sportOf(l)?.key}`),
      missing:Object.values(SPORT_ADAPTERS).flatMap(a => methods.filter(m => typeof a[m] !== 'function').map(m => `${a.key}.${m}`)),
      none:sportOf('xfl'), boxLabels:Object.keys(SPORT).map(l => sportOrDefaults(l).boxLabel), defaults:sportOrDefaults('xfl') === SPORT_DEFAULTS,
      keyStats:Object.values(SPORT_ADAPTERS).filter(a => a.keyStats).map(a => a.key),
      box:Object.fromEntries(Object.values(SPORT_ADAPTERS).map(a => [a.key, Object.keys(a.box).sort().join(',') + ' | ' + Object.keys(a.teamStats).sort().join(',')])),
      header:Object.fromEntries(Object.values(SPORT_ADAPTERS).map(a => [a.key, ['breakLabel', 'decidedFinal', 'heroStats', 'liveBadges', 'periodEnded', 'possession', 'timeoutsLeft'].filter(k => Object.hasOwn(a, k) && a[k]).join(' ')
        + ` | ${a.lineScore.regulation} ${[0, 1].map(i => a.lineScore.extraLabel(a.lineScore.regulation + i, a.lineScore.regulation)).join(',')}${a.lineScore.hitsErrors ? ' RHE' : ''}`])),
      periods:Object.values(SPORT_ADAPTERS).map(a => `${a.key}:${[1, 2, 4, 5].map(n => a.periodLabel(n)).join('/')}${a.chartPeriodLabels ? '' : ' (hidden)'}`) };
  });
  expect(r.leagues).toEqual(['nba:basketball', 'wnba:basketball', 'nfl:football', 'college-football:football', 'mlb:baseball', 'nhl:hockey', 'pwhl:hockey', 'usa.1:soccer', 'usa.nwsl:soccer']);
  expect(r.missing).toEqual([]);
  expect(r.none).toBeNull();
  expect(r.defaults).toBe(true);
  expect(r.boxLabels).toEqual(['Box Score', 'Box Score', 'Box Score', 'Box Score', 'Box Score', 'Box Score', 'Box Score', 'Lineups', 'Lineups']);
  expect(r.keyStats).toEqual(['football', 'basketball', 'hockey']);
  // the box score and team stats parts each sport adds to the shared tables
  // the game header's parts each sport has
  expect(r.header).toEqual({ football:'decidedFinal possession timeoutsLeft | 4 OT,2OT', basketball:'decidedFinal timeoutsLeft | 4 OT,2OT',
    hockey:'breakLabel decidedFinal heroStats liveBadges periodEnded timeoutsLeft | 3 OT,SO', soccer:' | 2 ET1,ET2', baseball:'decidedFinal | 9 10,11 RHE' });
  expect(r.box).toEqual({ football:' | ', basketball:'derived,end,groupTitles,startersBench | top', hockey:'columns,end,groups,star,tag,teams,title,top | afterRow',
    soccer:'own | own', baseball:' | ' });
});

// What each league loads on a game page: the NHL's own API, the PWHL's game center, season stats and game logs for player
// streaks (pxLoad), the scoreboard's live situation, and players' earlier games for in-game insights
test('each league loads its own extra game data', async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  const r = await page.evaluate(() => {
    const calls = [], loaders = ['loadNhlExtra', 'loadPwhlDetails', 'pxLoad', 'loadNhlLeaderRanks'], real = {};
    for (const n of loaders) { real[n] = window[n]; window[n] = () => { calls.push(n); return Promise.resolve(); }; }
    const out = {};
    for (const league of [...Object.keys(SPORT), 'xfl']) {
      const sport = sportOrDefaults(league), g = { league };
      calls.length = 0; sport.loadExtras({}, g, 'in', () => {});
      const extras = calls.join('+');
      calls.length = 0; sport.loadPreview({}, g);
      out[league] = [extras || '-', calls.join('+') || '-', sport.insightLogs ? 'logs' : '-', sport.liveSituation ? 'situation' : '-',
        sport.previewTeamStats(g).map(x => x[0]).join(',') || '-'].join(' ');
    }
    for (const n of loaders) window[n] = real[n];
    return out;
  });
  expect(r).toEqual({
    nba:'pxLoad pxLoad logs - avgPoints,avgPointsAgainst,threePointFieldGoalPct,avgRebounds',
    wnba:'pxLoad pxLoad logs - avgPoints,avgPointsAgainst,threePointFieldGoalPct,avgRebounds',
    nfl:'pxLoad pxLoad logs situation totalPointsPerGame,totalPointsPerGameAllowed,yardsPerGame,yardsPerGameAllowed',
    'college-football':'pxLoad pxLoad logs situation totalPointsPerGame,totalPointsPerGameAllowed,yardsPerGame,yardsPerGameAllowed',
    mlb:'pxLoad pxLoad logs situation -',
    nhl:'loadNhlExtra loadNhlLeaderRanks - - avgGoals,avgGoalsAgainst,powerPlayPct,penaltyKillPct',
    pwhl:'loadPwhlDetails - - - -',
    'usa.1':'- - - - -', 'usa.nwsl':'- - - - -', xfl:'- - - - -',
  });
});

// The shared game-page code asks the adapter; it doesn't check the league itself
test('play features, Gamecast and Summary dispatch through the sport adapter, not league checks', () => {
  const fs = require('fs'), path = require('path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const body = (f, name) => { const src = read(f), i = src.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
    return i < 0 ? null : src.slice(i, src.indexOf('\n}\n', i)); };
  const checks = [/\bfam\(/, /\bisHockey\(/, /\bisSoccer\(/, /league === '/, /\bpxFamily\(/, /\bfootballGame\(|\bbasketballGame\(|\bhockeyGame\(|\bsoccerGame\(|\bbaseballGame\(/];
  const found = [];
  for (const [f, name] of [['game-tabs.js', 'renderPlays'], ['game-tabs.js', 'scoringSummary'],
    ['gamecast.js', 'lastPlays'], ['gamecast.js', 'recentPlays'], ['game.js', 'playIds'], ['game.js', 'breakInfo'],
    ['gamecast.js', 'renderGamecast'], ['gamecast.js', 'quickCompare'], ['game-tabs.js', 'renderSummary'], ['game.js', 'tabList'],
    ['previews.js', 'renderPreview'], ['insights.js', 'insightPlayers'], ['game.js', 'wireGame']]) {
    const b = body(f, name);
    if (b == null) found.push(`${name} missing`); else found.push(...checks.filter(re => re.test(b)).map(re => `${name}: ${re}`));
  }
  // the game loader starts each sport's loads through the adapter
  const show = body('game.js', 'showGame') || '';
  found.push(...[/\bloadNhlExtra\(/, /\bloadPwhlDetails\(/, /\bpxLoad\(/, /\bloadGameSituation\(game\)[^\n]*fam\(|fam\([^\n]*loadGameSituation/].filter(re => re.test(show)).map(re => `showGame: ${re}`));
  if (!show) found.push('showGame missing');
  expect(found).toEqual([]);
});

// Step 4a (#90): the NHL and preview side data travel with the game (g.nx, g.px), filled in by loaders that are given
// the game they load for. Nothing outside game.js reads them from the global view.
test('side data comes with the game, not the global view', async ({ page }) => {
  const fs = require('fs'), path = require('path');
  const uses = fs.readdirSync(path.join(__dirname, '..', 'js')).filter(f => f !== 'game.js')
    .filter(f => /\bview\.(nx|px)\b/.test(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8')));
  expect(uses).toEqual([]);
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/#/changelog');
  await page.waitForFunction(() => typeof nhlLeaders === 'function');
  const r = await page.evaluate(() => {
    const team = (id, abbr) => ({ team:{ id, abbreviation:abbr, displayName:abbr } });
    const skater = (id, name, points) => ({ id, name, vals:{ goals:{ value:points, displayValue:String(points) }, assists:{ value:0, displayValue:'0' }, points:{ value:points, displayValue:String(points) } } });
    const nx = name => ({ playersDone:true, roster:{}, ranks:{}, players:{ 1:{ team:[skater('9', name, 20)] }, 2:{ team:[] } } });
    const g = { league:'nhl', state:'pre', s:{}, away:team('1', 'A'), home:team('2', 'B'), nx:nx('This Game') };
    view.nx = nx('Another Game');
    const el = document.createElement('div'); el.innerHTML = nhlLeaders(g);
    view.nx = null;
    return [...new Set([...el.querySelectorAll('li')].map(li => li.textContent.match(/This Game|Another Game/)?.[0]))];
  });
  expect(r).toEqual(['This Game']);
});
