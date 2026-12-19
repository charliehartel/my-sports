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

// The team overview's per-league rules, pinned to what each league did before they moved into LEAGUES
test('results, records and overview sections by league', async ({ page }) => {
  const r = await page.evaluate(() => Object.fromEntries(Object.keys(SPORT).map(l => {
    const L = leagueOf(l), sport = sportOf(l);
    return [l, [L.draws ? 'draws' : '', L.otPoint ? 'otPoint' : '', L.otWins ? 'otWins' : '', L.winPoints ? `win=${L.winPoints}` : '', L.typeOneIsRegular ? 'type1' : '',
      L.article ? '' : 'noThe', L.rankings ? 'ranked' : '', `upset>=${L.upsetMinGames}`, L.injuries ? 'injuries' : '', `overview=${L.overview}`, L.rookieWatch ? 'rookies' : '',
      `leaders=${sport.overviewLeaders.length}`, sport.teamStreaks ? 'ownStreaks' : ''].filter(Boolean).join(' ')];
  })));
  expect(r).toEqual({
    nba:'upset>=8 injuries overview=players leaders=3', wnba:'upset>=8 injuries overview=players leaders=3',
    nfl:'upset>=5 injuries overview=players leaders=3', 'college-football':'noThe ranked upset>=5 overview=players leaders=3',
    mlb:'upset>=8 injuries overview=players leaders=3', nhl:'otPoint win=2 upset>=8 injuries overview=players rookies leaders=3',
    pwhl:'otPoint otWins win=3 upset>=8 overview=null leaders=3',
    'usa.1':'draws win=3 type1 noThe upset>=8 overview=team leaders=0 ownStreaks', 'usa.nwsl':'draws win=3 type1 noThe upset>=8 overview=team leaders=0 ownStreaks',
  });
});

// The player page's per-league rules, pinned to what each league did before they moved into LEAGUES
test('player page rules by league', async ({ page }) => {
  const r = await page.evaluate(() => Object.fromEntries(Object.keys(SPORT).map(l => {
    const L = leagueOf(l), box = sportOf(l).playerBox;
    return [l, [L.contracts ? 'contracts' : '', L.undrafted ? 'undrafted' : '', L.rankBoard ? `board=${Object.keys(L.rankBoard).length}` : '', L.boardOnly ? 'boardOnly' : '',
      L.qualifiedRates ? 'qualified' : '', box.fromRosters ? 'rosters' : '', box.skipGroup ? 'groups' : '', box.played ? 'played' : '', box.skipStat ? 'skipStat' : '', box.derived ? 'derived' : ''].filter(Boolean).join(' ')];
  })));
  expect(r).toEqual({
    nba:'contracts undrafted played derived', wnba:'board=8 played derived', nfl:'contracts undrafted skipStat derived',
    'college-football':'board=8 skipStat derived', mlb:'qualified groups played', nhl:'played derived', pwhl:'played derived',
    'usa.1':'board=5 boardOnly rosters', 'usa.nwsl':'board=5 boardOnly rosters',
  });
});

// The home, league, team and roster pages' per-league rules, pinned to what each league did before they moved into LEAGUES
test('home, league, team and roster rules by league', async ({ page }) => {
  const r = await page.evaluate(() => Object.fromEntries(Object.keys(SPORT).map(l => {
    const L = leagueOf(l), sport = sportOf(l);
    return [l, [L.espnGroups ? `groups=${L.espnGroups}` : '', L.overallRecord ? 'overall' : '', L.ties ? 'ties' : '', L.splitSeason ? 'split' : '',
      L.seasonStats ? '' : 'noStats', L.espnTeamRecord ? '' : 'noEspnRecord', L.standingsBySeason ? '' : 'noSeasonStandings',
      L.statsFamily ? `stats=${L.statsFamily}` : '', L.logoDir ? `logos=${L.logoDir}` : '', L.leagueRanks ? `ranks=${L.leagueRanks}` : '',
      L.officialRoster ? 'officialRoster' : '', sport.cardForm ? 'form' : '', sport.pointsFromSchedule ? 'schedulePoints' : '', sport.teamStatsPage ? 'ownStatsPage' : ''].filter(Boolean).join(' ')];
  })));
  expect(r).toEqual({
    nba:'split ranks=nbaStats schedulePoints', wnba:'schedulePoints', nfl:'ties', 'college-football':'groups=80 overall stats=college logos=ncaa',
    mlb:'', nhl:'split ranks=nhlApi', pwhl:'split noStats noEspnRecord noSeasonStandings officialRoster',
    'usa.1':'logos=soccer form ownStatsPage', 'usa.nwsl':'logos=soccer form ownStatsPage',
  });
});

// The game page's per-league rules, pinned to what each league did before they moved into LEAGUES
test('game page rules by league', async ({ page }) => {
  const r = await page.evaluate(() => Object.fromEntries(Object.keys(SPORT).map(l => {
    const L = leagueOf(l);
    return [l, [L.schoolNames ? 'school' : '', L.oneLineNames ? 'oneLine' : '', L.postseason ? `post=${L.postseason.label}` : '',
      L.timeouts ? `timeouts=${L.timeouts.perGame}/${L.timeouts.lastQuarterMax || '-'}` : '', L.glossary ? `glossary=${L.glossary}` : '',
      L.rankNeedsGames ? 'rankNeedsGames' : '', L.gamecastAtStart ? 'gamecastAtStart' : '', L.gameCenter ? 'gameCenter' : '', L.watchLink ? 'watchLink' : ''].filter(Boolean).join(' ')];
  })));
  expect(r).toEqual({
    nba:'timeouts=7/4', wnba:'timeouts=5/- glossary=nba', nfl:'', 'college-football':'school post=Postseason glossary=nfl', mlb:'',
    nhl:'', pwhl:'rankNeedsGames gamecastAtStart gameCenter watchLink', 'usa.1':'oneLine', 'usa.nwsl':'oneLine',
  });
});

// Standings and the playoff race ask LEAGUES; they don't name leagues
test('standings and the playoff race read league rules, not league names', () => {
  const fs = require('fs'), path = require('path');
  const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  // a function's whole text: from its first line to the next line that starts at column 0 (closing lines included)
  const body = (f, name) => { const src = read(f), i = src.search(new RegExp(`^(const ${name} =|(async )?function ${name}\\()`, 'm'));
    if (i < 0) return null;
    const rest = src.slice(i + 1), end = rest.search(/\n(?![\s})\]])/);
    return src.slice(i, end < 0 ? undefined : i + 1 + end); };
  const checks = [/[=!]== '(nba|wnba|nfl|college-football|mlb|nhl|pwhl|usa\.1|usa\.nwsl)'/, /\bfam\(/, /\bisHockey\(/, /\bisSoccer\(/, /STAND_COLS|PLAYOFF_LINES|CLINCH_BY/];
  const found = [];
  for (const [f, name] of [['team-overview.js', 'raceTables'], ['team-overview.js', 'raceGap'], ['team-overview.js', 'teamRace'], ['team-overview.js', 'pointsLeague'],
    ['standings.js', 'renderStandings'], ['standings.js', 'standTable'], ['standings.js', 'playoffLines'], ['standings.js', 'rankOrder'], ['standings.js', 'clinchText'],
    // the team overview and schedule
    ['team-overview.js', 'regularRaceGame'], ['team-overview.js', 'watchTeamPhrase'], ['team-overview.js', 'matchupUpsetReason'], ['team-overview.js', 'upsetRecord'],
    ['team-overview.js', 'pregameUpsetReason'], ['team-overview.js', 'fanRaceTeams'], ['team-overview.js', 'overviewLeaders'], ['team-overview.js', 'loadLeaderRanks'],
    ['team-overview.js', 'injuryLeague'], ['team-overview.js', 'overviewStreakFinals'], ['team-overview.js', 'overviewPlayerStreaks'], ['team-overview.js', 'renderRookieWatch'],
    ['team-overview.js', 'loadTeamOverview'], ['team-overview.js', 'overviewRecord'], ['team-overview.js', 'resultsChart'], ['team-overview.js', 'renderTeamOverview'],
    ['team-overview.js', 'srow'], ['team-overview.js', 'renderTeamSchedule'],
    // the player page
    ['player.js', 'playerBio'], ['player.js', 'ranksFromTeamStats'], ['player.js', 'playerRankSource'], ['player.js', 'playerLeaderRanks'], ['player.js', 'loadPlayerRanks'],
    ['player.js', 'playerBoxStats'], ['player.js', 'playerLogStreaks'], ['player.js', 'showPlayer'],
    // home, league, team, team stats and roster pages
    ['home.js', 'sbQuery'], ['home.js', 'cardHasStandings'], ['home.js', 'standingsByTeam'], ['home.js', 'fillCardStandings'], ['home.js', 'scoreboardPointsRecord'],
    ['home.js', 'finalCardResult'], ['home.js', 'cardStreak'], ['home.js', 'teamRow'], ['home.js', 'logoSrc'],
    ['league.js', 'showLeague'], ['league.js', 'leagueHead'], ['league.js', 'renderLeague'], ['league.js', 'leagueBoardUrl'], ['league.js', 'sortFam'], ['league.js', 'loadLeagueStats'],
    ['team.js', 'seasonLabel'], ['team.js', 'showTeam'], ['team.js', 'teamHeaderParts'], ['team.js', 'lastFiveText'], ['standings.js', 'loadStandings'],
    ['team-stats.js', 'teamTiles'], ['team-stats.js', 'renderTeamStatsPage'], ['team-stats.js', 'playerColumns'],
    ['team-overview.js', 'loadTeamStats'], ['team-overview.js', 'loadTeamRanks'], ['team-overview.js', 'renderTeam'], ['roster.js', 'loadRoster'], ['roster.js', 'renderRoster'],
    // the game page's shared tables
    ['game-tabs.js', 'renderBox'], ['game-tabs.js', 'renderTeamStats'], ['game-tabs.js', 'winProb'], ['game-tabs.js', 'scoringSummary'], ['game-tabs.js', 'renderPlays'], ['game-tabs.js', 'renderSummary'],
    // the game header, line score, timeouts and final labels
    ['game.js', 'endOfPeriod'], ['game.js', 'gameCtx'], ['game.js', 'statGlossary'], ['game.js', 'timeoutsLeft'], ['game.js', 'sogMid'], ['game.js', 'tolMid'],
    ['game.js', 'winBanner'], ['game.js', 'hero'], ['game.js', 'divRank'], ['game.js', 'linescore'], ['game.js', 'loadGameSituation'],
    ['normalize.js', 'decidedFinal'], ['normalize.js', 'playoffLabel'],
    // Bay Area TV and the preview's player streaks and milestones
    ['bay-tv.js', 'isPackage'], ['bay-tv.js', 'bayArea'], ['bay-tv.js', 'refineBay'], ['game.js', 'loadGameBay'],
    ['previews.js', 'scheduleRecentEvents'], ['previews.js', 'previewMatchup'], ['previews.js', 'seriesResult'], ['previews.js', 'pxBall'], ['previews.js', 'pxBase'],
    ['previews.js', 'pxStreakCandidates'], ['previews.js', 'pxMilestonePlayers'], ['previews.js', 'pxMilestones'], ['previews.js', 'pxLoadDetails']]) {
    const b = body(f, name);
    if (b == null) found.push(`${name} missing`); else found.push(...checks.filter(re => re.test(b)).map(re => `${name}: ${re}`));
  }
  expect(found).toEqual([]);
});

// Bay Area TV rules by league (bay-tv.js BAY.rules) and which leagues get career milestones in the preview
test('Bay Area TV rules and preview milestones by league', async ({ page }) => {
  await page.goto('/#/changelog');
  await page.waitForFunction(() => typeof bayArea === 'function');
  const r = await page.evaluate(() => Object.fromEntries(Object.keys(SPORT).map(l => {
    const R = bayRules(l);
    return [l, [...Object.keys(R).sort(), leagueOf(l).careerMilestones ? 'milestones' : ''].filter(Boolean).join(' ')];
  })));
  expect(r).toEqual({
    nba:'milestones', wnba:'milestones', nfl:'localTv regional sameSlot milestones', 'college-football':'', mlb:'regional',
    nhl:'package milestones', pwhl:'listings skip milestones', 'usa.1':'nationalStreams milestones', 'usa.nwsl':'allNational nationalStreams milestones',
  });
});
