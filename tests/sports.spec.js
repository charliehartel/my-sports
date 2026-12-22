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

// Step 4 (#90): a page's data travels with it. `page` (core.js) is the page on screen, made from its address. Loaders are
// given the page they load for; renderers get the page (or a game's context, gameCtx(game)) and nothing else. Only code
// that runs for whatever is on screen uses `page`.
test('only the page drivers use the page on screen', () => {
  const fs = require('fs'), path = require('path'), dir = path.join(__dirname, '..', 'js');
  const DRIVERS = {
    'core.js':['page', 'keptPages', 'openPage', 'setPage'],
    'game.js':['tickLive', 'tickBreak', 'isCurrentGame', 'showGame'],
    'team.js':['showTeam', 'loadTeamHeader'],
    'team-overview.js':['setInterval', 'loadTeamAltColor', 'renderTeam'], // the evening rookie refresh; a late team color; the check it's on screen
    'team-stats.js':['wireTeam', 'loadLast10'],
    'league.js':['showLeague'], 'player.js':['showPlayer'], 'news.js':['wireNews'],
  };
  const uses = [], old = [];
  for (const f of fs.readdirSync(dir).filter(f => !['router.js', 'changelog.js'].includes(f))) {
    let fn = '', comment = false;
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
      fn = line.match(/^(?:async )?function (\w+)/)?.[1] || line.match(/^(?:const|let) (\w+) =/)?.[1] || line.match(/^(setInterval)\(/)?.[1] || fn;
      if (/^\s*\/\*/.test(line)) comment = true;
      const code = comment ? '' : line.replace(/^\s*\/\/.*/, '').replace(/\s\/\/ .*/, '');
      if (/\*\//.test(line)) comment = false;
      if (/\bpage(?:\.\w| [!=]==|[,)])|[!=]?=+ page\b|\b(?:keptPages|openPage|setPage)\b/.test(code) && !DRIVERS[f]?.includes(fn)) uses.push(`${f}:${i + 1} ${fn}`);
      if (/\b[tlp]view\b|\bview\.\w/.test(code)) old.push(`${f}:${i + 1}`);
    });
  }
  expect(uses).toEqual([]);
  expect(old).toEqual([]); // the four globals `page` replaced
});

test('moving between pages carries nothing over; the last team, league and player pages are kept', async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  await page.waitForFunction(() => typeof openPage === 'function');
  const r = await page.evaluate(() => {
    const out = {};
    const opens = { game:id => openPage('game', 'nhl', id), team:id => openPage('team', 'nhl', id), league:id => openPage('league', id === '1' ? 'nhl' : 'nba'), player:id => openPage('player', 'nhl', id) };
    // every field of a page set to something, in place too (a Set or a list shared between pages would show it)
    const dirty = p => { for (const k of [...Object.keys(p), 'extra']) if (!['kind', 'league', 'id'].includes(k)) { p[k] instanceof Set ? p[k].add('STALE') : p[k] = 'STALE'; } return p; };
    const stale = p => Object.keys(p).filter(k => p[k] === 'STALE' || p[k] instanceof Set && p[k].has('STALE'));
    for (const [kind, open] of Object.entries(opens)) {
      const first = dirty(open('1')), again = open('1') === first;
      const other = open('2'), fresh = stale(other), named = [other.kind, other.league, other.id];
      openPage('home');
      const back = open('2') === other; // straight back to the last one of its kind
      openPage('home'); const third = open('1'); // the one before it
      out[kind] = { again, fresh, named, back, before:stale(third) };
    }
    openPage('home'); out.home = Object.keys(page);
    return out;
  });
  const page2 = (kind, league, id, back) => ({ again:true, fresh:[], named:[kind, league, id], back, before:[] });
  expect(r).toEqual({ game:page2('game', 'nhl', '2', false), team:page2('team', 'nhl', '2', true),
    league:page2('league', 'nba', undefined, true), player:page2('player', 'nhl', '2', true), home:['kind'] });
});

test('from one game to another by address: its own tab, period and data', async ({ page }) => {
  const games = Object.fromEntries(['nhl-final', 'nhl-shootout'].map(f => require(`./fixtures/${f}.json`)).map(s => [String(s.header.id), s]));
  const [a, b] = Object.keys(games);
  await page.route(/espn\.com|nhle\.com/, r => { const id = new URL(r.request().url()).searchParams.get('event'); return r.fulfill({ json:/\/summary/.test(r.request().url()) ? games[id] : { events:[] } }); });
  await page.goto(`/?view=bayarea#/g/nhl/${a}`);
  await page.getByRole('tab', { name:'Play-by-Play' }).click();
  await page.locator('[data-period="2"]').click();
  await expect(page.locator('[data-period="2"]')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(id => { location.hash = `#/g/nhl/${id}`; }, b);
  await expect.poll(() => page.evaluate(() => [window.location.hash, !!document.querySelector('.score-hero')])).toEqual([`#/g/nhl/${b}`, true]);
  await expect(page.locator('.tab[aria-selected="true"]')).toHaveText('Box Score');
  await page.getByRole('tab', { name:'Play-by-Play' }).click();
  await expect(page.locator('[data-period="all"]')).toHaveAttribute('aria-pressed', 'true');
});

test('a team page draws from its own data, whatever page is on screen', async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  await page.waitForFunction(() => typeof renderTeamOverview === 'function');
  const r = await page.evaluate(() => {
    const mk = (league, id, tag) => {
      const side = (id, name, score, winner) => ({ id, name, short:name, abbr:name.slice(0, 3), score, winner });
      const sched = [{ id:'1' + id, league, state:'post', completed:true, date:new Date(Date.now() - 864e5), detail:'Final', home:side(id, tag, 3, true), away:side('99', tag + ' Rival', 1, false) }];
      const stat = (name, value) => ({ name, value, displayValue:String(value) });
      const row = (id, name) => ({ team:{ id, displayName:name, abbreviation:name.slice(0, 3) }, stats:[stat('wins', 10), stat('losses', 5), stat('points', 20), stat('gamesPlayed', 15)] });
      const info = { id, displayName:tag, abbreviation:tag.slice(0, 3) };
      const leader = { athlete:{ id:'7', displayName:tag + ' Star', shortName:tag + ' Star' }, statistics:[{ stats:[stat('goals', 9), stat('points', 20), stat('games', 15)] }] };
      return { league, id, info, tab:'stats', sched, schedCurrent:2027, season:2027, statSeason:2027, statCurrent:2027, stype:2, showAll:null, sort:null, cat:null, allCols:false, note:tag,
        stats:{ results:{ stats:{ categories:[] } } }, players:{ results:[{ name:'team', displayName:'Skaters', leaders:[leader] }] },
        stand:{ children:[{ name:'West', children:[{ name:'Pacific', standings:{ entries:[row(id, tag)] } }] }] }, standSeason:2027, standCurrent:2027,
        overview:{ id, league, info, sched, injuries:[{ id:'8', name:tag + ' Hurt', pos:'C', status:'Out', grp:'out', injury:'Knee', back:'', date:new Date().toISOString() }], leaders:[], playerStreaks:{ rows:[{ id:'7', name:tag + ' Star', pos:'C', streaks:[{ hot:true, n:5, text:'goals in 5', stats:[] }] }] } } };
    };
    const draw = team => { settlePlayerTable(team); return [renderTeamOverview, renderTeamSchedule, renderTeamStatsPage, renderStandings].map(f => f(team)).join('\n'); };
    const sharks = mk('nhl', '18', 'Mine'), alone = draw(sharks);
    setPage({ ...mk('nba', '9', 'Other'), kind:'team', sort:{ key:'_name', dir:'asc' }, allCols:true });
    const beside = draw(sharks), before = document.querySelector('#app').innerHTML;
    renderTeam(sharks); // not the page on screen: not drawn
    return { same:alone === beside, leaked:/Other/.test(beside), own:/Mine Star/.test(beside) && /Mine Hurt/.test(beside) && /Mine Rival/.test(beside), undrawn:document.querySelector('#app').innerHTML === before };
  });
  expect(r).toEqual({ same:true, leaked:false, own:true, undrawn:true });
});

test('a game draws from its own data and selections, whatever game is on screen', async ({ page }) => {
  const final = require('./fixtures/nhl-final.json'), other = require('./fixtures/nhl-shootout.json');
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  await page.waitForFunction(() => typeof gameCtx === 'function');
  const r = await page.evaluate(([a, b]) => {
    const team = (id, name) => ({ id, name, vals:{ goals:{ value:20, displayValue:'20' }, points:{ value:20, displayValue:'20' }, assists:{ value:0, displayValue:'0' } } });
    const mk = (s, tag) => {
      const game = newGame('nhl', String(s.header.id)), ids = s.header.competitions[0].competitors.map(c => String(c.team.id));
      game.s = s; game.bay = { lvl:1, label:tag, why:tag };
      game.nx = { playersDone:true, roster:{}, ranks:{}, logs:{}, career:{}, lines:{ seen:{}, samples:[], goals:{} }, players:Object.fromEntries(ids.map(id => [id, { team:[team('9' + id, tag)] }])) };
      return game;
    };
    const draw = game => { const g = gameCtx(game); return tabList(g).map(t => { g.ui.tab = t.key; return hero(g) + t.render(g) + pwhlSource(g); }).join('\n'); };
    const mine = mk(a, 'This Game');
    mine.period = '2'; mine.shotTeam = String(a.header.competitions[0].competitors[0].team.id); mine.tab = 'plays';
    const alone = draw(mine);
    // another game on screen, with its own side data, period and shot team
    const another = mk(b, 'Another Game'); another.period = '1'; another.fresh = new Set(a.plays.map(p => String(p.id)));
    page = another;
    const beside = draw(mine), theirs = draw(another);
    page = { kind:'changelog' };
    const el = document.createElement('div'); el.innerHTML = beside;
    return { same:alone === beside, leaked:/Another Game/.test(beside), own:/This Game/.test(beside), theirs:/Another Game/.test(theirs) && !/This Game/.test(theirs),
      period:[...new Set([...el.querySelectorAll('[data-period][aria-pressed="true"]')].map(x => x.textContent))], fresh:el.querySelectorAll('li.new').length };
  }, [final, other]);
  expect(r).toEqual({ same:true, leaked:false, own:true, theirs:true, period:['2nd'], fresh:0 });
});
