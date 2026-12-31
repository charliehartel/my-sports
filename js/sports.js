/* ---------- Sport adapters ----------
   What differs by sport, in one place. Each sport family has one adapter: its game model and the game-page features built on
   it. Pages look the sport up with sportOf(league) instead of checking the league. Families: football (NFL, college),
   basketball (NBA, WNBA), hockey (NHL, PWHL), soccer (MLS, NWSL), baseball (MLB).

   Adapter = {
     key,                 'football' | 'basketball' | 'hockey' | 'soccer' | 'baseball'
     game(g),             the sport's model for a game page's game
     playsTab(g, live),   the Plays tab
     scoringSummary(g),   the scoring summary box ('' when nothing has scored)
     lastPlays(g, n),     the latest n plays worth listing, newest first
     playRow(g, p),       one play for a list
     playIds(s, league),  every play id in a summary: new plays are the ids not seen before
     breakStop(g, L),     a break in play from the status and plays, for trackGameBreak; L is BREAK_SECS for the league
     playPeriod(p),       optional: a model play's period, for win probability's shading
     boxLabel,            the box score tab's name
     keyStats,            Gamecast's Key stats: ESPN team statistic names, in order (none: no Key stats box)
     gamecastLive(g),     Gamecast's sections before the latest plays: the live situation, insights, streaks
     gamecastCharts(g),   sections between the latest plays and win probability
     gamecastEnd(g),      sections between the scoring summary and leaders
     gamecastEmpty(g),    what Gamecast says when it has nothing to show ('' for nothing)
     summaryTop(g),       the Summary tab's sections before win probability
     summaryEnd(g),       its sections between the scoring summary and leaders
     preview(g),          the Pregame tab, or null for the shared one (info, matchup, leaders, injuries, series)
     previewTeamStats(g), the matchup's season stat rows before a game: [ESPN stat name, label, unit?]
     insightPlayers(g),   ids of the players whose earlier games the in-game insights compare against
     insightLogs,         true: load those players' game logs once a game starts
     liveSituation,       true: poll the scoreboard's situation during the game (down and distance, count and runners)
     loadExtras(game, g, state, fail),  start loading the sport's extra game data: the NHL's API, the PWHL's game
                          center, season stats and logs for player streaks
     loadPreview(game, g), start loading what the Pregame tab adds when it opens (a promise), or null
     finalDetail(g, text), a final's status on the game page, when the plays know better than ESPN's
     finalNote(g),        a few words after a final's status on the game page ("5 rounds" after Final/SO), or ''
     The team overview:
     overviewLeaders,     its season leader tiles: [ESPN stat group, stat, label]
     streakCandidates(league, players), the players whose recent games it checks for streaks (players: stat groups)
     streakRows(log, candidate), a candidate's streaks from his game log
     teamStreaks(league, id, finals, refresh, active), optional: the sport's own streak loader (soccer: from match data)
     The player page:
     playerBox:           a player's line from a game's summary (his current or latest game):
       fromRosters        soccer: from the lineups, not the box score
       skipGroup(group, { baseballGroup, filled }), a box score group that isn't his line (baseball: batting or pitching)
       played(league, vals, some, player), false: he's listed but didn't play (no minutes, no ice time, no plate appearance)
       skipStat(key, group, { log, passing }), a column that belongs to another of his groups (football interceptions)
       derived(league, { fields, count, put, pctFrom }), stats worked out from the line (NHL points, shooting percentages)
     playerStreaks(league, { games, has, add, addRole }), his streaks from his game log (has: the log's stat names;
                          add(appearances, runs); addRole(role, appearances): the px rules for a role)
     Team and home pages:
     teamTiles({ team, S, O, pp, v, d, fix, add }), the Team Stats tab's headline tiles (S, O: the team's and opponents' stats
                          by category; v/d: value/display; add(label, value, tip))
     pointsFromSchedule,  true: points for and against per game come from the team's schedule (ESPN's basketball stats
                          don't have points allowed)
     loadTeamStats(team, active), teamStatsPage(team), optional: the sport's own Team Stats tab (soccer, from standings and lineups)
     cardForm,            true: game cards show recent form (W-D-L) from match results, and no winning-streak flame
     The game page's tables:
     box:                 the box score: own(g) (the sport's own tab: soccer's lineups), teams(g, teams) (which teams
                          to show), groups(g, groups) (ESPN's stat groups, merged or reordered), columns(g, group) (its
                          own columns: { labels, descs, pick(stats) }), derived(group) (columns worked out from the
                          line: { labels, calc(stats) }), title(g, group), star(g, athlete) (three-star marks),
                          tag(g, athlete) (a short tag after the name: a goalie's W, L or OTL),
                          startersBench (split each table), groupTitles (false: no title over each table),
                          top(g), end(g) (sections above and below the tables)
     teamStats:           the Team stats tab: own(g, away, home, vars), top(g, away, home, vars), afterRow(g, stat, away, home)
     periodLabel(n, g),   a period's short name on the win probability chart ("Q2", "P3", "OT")
     chartPeriodLabels,   false: no period names on the chart (baseball's innings)
     The game header:
     lineScore:           { regulation, extraLabel(i, regulation, g), hitsErrors }: the line score's columns (periods after
                          regulation: OT, 2OT; ET1, PK; SO), and baseball's R/H/E
     timeoutsLeft(g, team, side, period), { left, max } for the header's TOL, or null (no team timeouts)
     heroStats(g),        extra numbers under the clock (hockey's shots on goal)
     breakLabel(g),       the live status during a break, in place of ESPN's ("2nd Intermission")
     liveBadges(g),       badges under the clock (the NHL's power play and empty net)
     periodEnded(g, detail), true: a period is over though ESPN still says in progress (the NHL's "End of Regulation")
     possession,          true: the scoreboard's live situation has possession and timeouts (football)
     decidedFinal({ league, a, h, ended, period, detail, seasonType }), 'Final', 'Final/OT'… for a game ESPN still has
                          in progress that can't go on (see decidedFinal in normalize.js), or ''
     pxStreakRoles(top),  the players the preview checks for streaks: top(group, stat, n, role) is the team's top n by
                          a stat (football by default: the QB, two rushers, four receivers, two pass rushers)
   }
   The Gamecast and Summary sections are arrays of HTML ('' to skip one), each called when its place on the page comes up.
   Methods call the sport files' functions when they run, so this file can load in any order. */

// What every adapter has unless it says otherwise
const SPORT_DEFAULTS = {
  boxLabel:'Box Score', keyStats:null,
  gamecastLive:() => [], gamecastCharts:() => [], gamecastEnd:() => [], gamecastEmpty:() => '',
  summaryTop:() => [], summaryEnd:() => [],
  preview:() => null, previewTeamStats:() => [], insightPlayers:() => [], insightLogs:false, liveSituation:false,
  loadExtras:() => {}, loadPreview:() => null, finalDetail:(g, text) => text, finalNote:() => '',
  overviewLeaders:[], streakCandidates:() => [], streakRows:() => [],
  playerBox:{}, playerStreaks:() => {},
  teamTiles:() => {}, pointsFromSchedule:false, loadTeamStats:null, teamStatsPage:null, cardForm:false,
  box:{}, teamStats:{}, periodLabel:n => footballQuarter(n), chartPeriodLabels:true,
  lineScore:{ regulation:4, extraLabel:(i, regs) => i === regs ? 'OT' : `${i - regs + 1}OT` },
  timeoutsLeft:null, heroStats:null, breakLabel:null, liveBadges:null, periodEnded:null, possession:false, decidedFinal:null,
  pxStreakRoles:top => [...top('passing', 'passingYards', 1, 'qb'), ...top('rushing', 'rushingYards', 2, 'rb'), ...top('receiving', 'receivingYards', 4, 'wr'), ...top('defensive', 'sacks', 2, 'def')],
};
// Four quarters: over when a quarter at or after the 4th has ended with the score apart ("Final/2OT" after two)
// (an NFL regular-season overtime can also end tied)
function fourQuarterFinal({ league, a, h, ended, period, seasonType }){
  if (!ended || period < 4) return '';
  if (a !== h) return period > 4 ? (period - 4 > 1 ? `Final/${period - 4}OT` : 'Final/OT') : 'Final';
  return leagueOf(league).ties && period >= 5 && seasonType !== 3 ? 'Final/OT' : '';
}
// Football, basketball and baseball: player streaks, milestones and the preview from season stats and game logs (pxLoad)
const PLAYER_STREAKS = {
  streakCandidates:(league, players) => pxStreakCandidates(league, players),
  streakRows:(log, c) => c.role === 'sp' ? pitchingStreaks(log) : pxStreakRows(log, c),
  preview:g => pxPreview(g),
  loadExtras:(game, g, state, fail) => { pxLoad(game, g).catch(fail); },
  loadPreview:(game, g) => pxLoad(game, g),
  insightLogs:true,
};
// Play ids straight from ESPN's summary: the sports whose models keep ESPN's play ids and order
const espnPlayIds = s => (s.plays || []).map(p => String(p.id));

const SPORT_ADAPTERS = {
  football: {
    key:'football',
    game:g => footballGame(g),
    playsTab:(g, live) => footballPlaysTab(g, live),
    scoringSummary:g => footballScoringSummary(g),
    lastPlays:(g, n) => footballGame(g).plays.slice(-n).reverse(),
    playRow:(g, p) => footballPlayRow(g, p),
    playIds:(s, league) => footballGame({ s, league }).plays.map(p => p.id).filter(id => id != null),
    breakStop:(g, L) => footballBreak(footballGame(g), g.league, L),
    playPeriod:p => p.period,
    possession:true,
    timeoutsLeft:(g, c, side) => {
      const n = g.sit?.[side + 'Timeouts'];
      return n == null || n < 0 ? null : { left:Math.min(n, 3), max:3 };
    },
    decidedFinal:fourQuarterFinal,
    keyStats:['totalYards', 'netPassingYards', 'rushingYards', 'thirdDownEff', 'turnovers', 'possessionTime', 'totalPenaltiesYards'],
    gamecastLive:g => [nflField(g), fbInsights(g), pxStreaks(g)],
    summaryTop:g => [fbInsights(g)],
    summaryEnd:g => [pxStreaks(g)],
    ...PLAYER_STREAKS,
    previewTeamStats:() => [['totalPointsPerGame', 'Points / game'], ['totalPointsPerGameAllowed', 'Points allowed / game'], ['yardsPerGame', 'Yards / game'], ['yardsPerGameAllowed', 'Yards allowed / game']],
    insightPlayers:g => fbInsightPlayers(g),
    overviewLeaders:[['passing', 'passingYards', 'Passing yards'], ['rushing', 'rushingYards', 'Rushing yards'], ['receiving', 'receivingYards', 'Receiving yards']],
    playerBox:{
      // a quarterback's interceptions are thrown, a defender's are made: keep the one for his main group
      skipStat:(key, group, { log, passing }) => key === 'interceptions' && log.names.length && (group.name === 'passing') !== passing,
      derived:(league, { count, pctFrom }) => pctFrom('completionPct', 'CMP%', count('completions'), count('passingAttempts')),
    },
    playerStreaks:(league, { games, has, addRole }) => {
      if (has('passingAttempts')) addRole('qb', games.filter(g => PX_N(g, 'passingAttempts') > 0));
      if (has('rushingYards')) addRole('rb');
      if (has('receivingYards')) addRole('wr');
      if (has('sacks') && !has('passingAttempts')) addRole('def');
    },
    teamTiles:({ S, O, pp, v, d, fix, add, tiles }) => {
      const gp = v(S, 'passing', 'teamGamesPlayed') || v(S, 'general', 'gamesPlayed');
      add('Points / game', d(S, 'scoring', 'totalPointsPerGame'));
      add('Allowed / game', d(O, 'scoring', 'totalPointsPerGame'));
      add('Yards / game', fix(v(S, 'rushing', 'totalYards') / gp));
      add('Allowed yds / game', fix(v(O, 'rushing', 'totalYards') / gp));
      add('Yards / play', fix(v(S, 'rushing', 'totalYards') / v(S, 'rushing', 'totalOffensivePlays'), 2));
      add('Allowed yds / play', fix(v(O, 'rushing', 'totalYards') / v(O, 'rushing', 'totalOffensivePlays'), 2));
      add('3rd down %', fix(v(S, 'miscellaneous', 'thirdDownConvPct')));
      add('Red zone TD %', fix(v(S, 'miscellaneous', 'redzoneTouchdownPct')));
      add('Turnover margin', d(S, 'miscellaneous', 'turnOverDifferential'));
      add('Sacks / allowed', v(S, 'defensive', 'sacks') != null ? `${d(S, 'defensive', 'sacks')} / ${d(S, 'passing', 'sacks')}` : null);
    },
    liveSituation:true,
  },
  basketball: {
    key:'basketball',
    game:g => basketballGame(g),
    playsTab:(g, live) => basketballPlaysTab(g, live),
    scoringSummary:() => '',
    lastPlays:(g, n) => (basketballGame(g)?.plays || []).slice(-n).reverse(),
    playRow:(g, p) => basketballPlayRow(g, p),
    playIds:espnPlayIds,
    breakStop:(g, L) => basketballBreak(g, basketballGame(g), L),
    keyStats:['fieldGoalPct', 'threePointFieldGoalPct', 'totalRebounds', 'assists', 'totalTurnovers', 'pointsInPaint', 'fastBreakPoints'],
    gamecastLive:g => [nbaLive(g), ballInsights(g), pxStreaks(g)],
    gamecastCharts:g => [nbaShots(g)],
    summaryTop:g => [ballInsights(g)],
    summaryEnd:g => [pxStreaks(g)],
    ...PLAYER_STREAKS,
    previewTeamStats:() => [['avgPoints', 'Points / game'], ['avgPointsAgainst', 'Points allowed / game'], ['threePointFieldGoalPct', '3-point shooting', '%'], ['avgRebounds', 'Rebounds / game']],
    insightPlayers:g => ballInsightRows(g).filter(r => r.value >= r.min * .75).map(r => r.id),
    overviewLeaders:[['game', 'avgPoints', 'Points per game'], ['game', 'avgRebounds', 'Rebounds per game'], ['game', 'avgAssists', 'Assists per game']],
    playerBox:{
      // listed with 0:00 and nothing else: didn't play (a few seconds still count)
      played:(league, vals, some) => vals.minutes == null || some(['minutes', 'points', 'rebounds', 'assists', 'blocks', 'steals', 'fouls'])
        || /^0+:0*[1-9]\d*$/.test(vals.minutes),
      derived:(league, { fields, pctFrom }) => {
        for (const [pair, key, label] of [['fieldGoalsMade-fieldGoalsAttempted', 'fieldGoalPct', 'FG%'],
          ['threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'threePointPct', '3P%'],
          ['freeThrowsMade-freeThrowsAttempted', 'freeThrowPct', 'FT%']]) {
          const split = String(fields.get(pair)?.value ?? '').match(/^(\d+)[/-](\d+)$/);
          if (split) pctFrom(key, label, Number(split[1]), Number(split[2]));
        }
      },
    },
    playerStreaks:(league, { addRole }) => addRole('ball'),
    pointsFromSchedule:true,
    box:{
      derived:gp => nbaDerived(gp), startersBench:true, groupTitles:false,
      end:() => `<div class="note">TS% (true shooting) and eFG% (effective field goal) are calculated from the box score.</div>`,
    },
    teamStats:{ top:(g, a, h, vars) => nbaAdvanced(g, a, h, vars) },
    periodLabel:n => nbaPer(n),
    // a game's allowance (LEAGUES timeouts: NBA 7, at most 4 in the 4th; WNBA 5); each overtime 2 more, unused ones don't carry over
    timeoutsLeft:(g, c, side, per) => {
      const T = leagueOf(g.league).timeouts || { perGame:7 };
      const mine = (basketballGame(g)?.plays || []).filter(p => /^(full |20 sec\.? |short )?timeout$/i.test(p.label) && p.teamId === String(c.team?.id));
      const used = f => mine.filter(p => f(p.period || 0)).length;
      if (per > 4) return { left:Math.max(0, 2 - used(n => n === per)), max:2 };
      let left = Math.max(0, T.perGame - used(n => n <= 4));
      if (per === 4 && T.lastQuarterMax) left = Math.min(left, Math.max(0, T.lastQuarterMax - used(n => n === 4)));
      return { left, max:T.perGame };
    },
    decidedFinal:fourQuarterFinal,
    pxStreakRoles:top => top('game', 'avgPoints', 8, 'ball'), // the top 8 scorers
    // pace-adjusted ratings from season totals
    teamTiles:({ S, O, pp, v, d, fix, add, tiles }) => {
      const o = S.offensive || {};
      const tot = n => o[n]?.value;
      const poss = tot('fieldGoalsAttempted') + 0.44 * tot('freeThrowsAttempted') - tot('offensiveRebounds') + tot('turnovers');
      add('Points / game', d(S, 'offensive', 'avgPoints'));
      if (pp) { add('Allowed / game', fix(pp.pa)); add('Point diff / game', (pp.pf - pp.pa >= 0 ? '+' : '') + fix(pp.pf - pp.pa)); }
      add('Offensive rating', fix(100 * tot('points') / poss), 'Points per 100 possessions (estimated from season totals)');
      add('True shooting %', fix(100 * tot('points') / (2 * (tot('fieldGoalsAttempted') + 0.44 * tot('freeThrowsAttempted')))));
      add('eFG%', fix(100 * (tot('fieldGoalsMade') + 0.5 * tot('threePointFieldGoalsMade')) / tot('fieldGoalsAttempted')));
      add('3P%', d(S, 'offensive', 'threePointFieldGoalPct'));
      add('3PA / game', d(S, 'offensive', 'avgThreePointFieldGoalsAttempted'));
      add('Assists / game', d(S, 'offensive', 'avgAssists'));
      add('Rebounds / game', d(S, 'general', 'avgRebounds'));
      add('Turnover %', fix(100 * tot('turnovers') / poss), 'Turnovers per 100 possessions');
      add('AST/TO', d(S, 'general', 'assistTurnoverRatio'));
    },
  },
  hockey: {
    key:'hockey',
    game:g => hockeyGame(g),
    playsTab:(g, live) => hockeyPlaysTab(g, live),
    scoringSummary:g => hockeyScoringSummary(g),
    lastPlays:(g, n) => (hockeyGame(g)?.plays || []).filter(p => hockeyShown(p) && p.text).slice(-n).reverse(),
    playRow:(g, p) => hockeyPlayRow(g, p),
    playIds:espnPlayIds,
    breakStop:(g, L) => hockeyBreak(g, L),
    keyStats:['shotsTotal', 'powerPlayGoals', 'powerPlayOpportunities', 'faceoffPercent', 'hits', 'blockedShots', 'takeaways', 'giveaways', 'penaltyMinutes'],
    // One layout for both leagues. Streaks, who's on the ice and milestones need player data only the NHL has
    // the shootout, when there is one, comes first
    gamecastLive:g => [hockeyShootoutBox(g), nhlLive(g), nhlPenaltyBox(g), nhlChancesBox(g), nhlInsights(g), ...g.league === 'nhl' ? [nhlStreaks(g), nhlOnIce(g)] : [], nhlShots(g), ...g.league === 'nhl' ? [nhlMilestones(g)] : []],
    gamecastEnd:g => [hockeyShootoutSummary(g), nhlPenaltySummary(g)],
    gamecastEmpty:g => g.league === 'pwhl' ? '<div class="empty">Live game details are unavailable.</div>' : '',
    summaryTop:g => [nhlThreeStars(g), hockeyShootoutBox(g), nhlChancesBox(g), nhlInsights(g)],
    summaryEnd:g => [hockeyShootoutSummary(g), nhlPenaltySummary(g), ...g.league === 'nhl' ? [nhlStreaks(g), nhlMilestones(g)] : []],
    preview:g => g.league === 'nhl' ? nhlPreview(g) : [previewInfo(g), previewMatchup(g), previewSeries(g)].join(''), // the PWHL has no season player stats
    previewTeamStats:g => g.league === 'nhl' ? [['avgGoals', 'Goals / game'], ['avgGoalsAgainst', 'Goals allowed / game'], ['powerPlayPct', 'Power play', '%'], ['penaltyKillPct', 'Penalty kill', '%']] : [],
    loadExtras:(game, g, state, fail) => { if (g.league === 'nhl') loadNhlExtra(game, g, state).catch(fail); else if (g.league === 'pwhl') { loadPwhlDetails(game, g); loadPwhlSeries(game, g); } },
    loadPreview:(game, g) => g.league === 'nhl' ? loadNhlLeaderRanks(game, g) : g.league === 'pwhl' ? loadPwhlSeries(game, g) : null,
    // ESPN can call a shootout "Final/OT" at first
    finalDetail:(g, text) => hockeyShootout(hockeyGame(g)) ? text.replace(/\/OT\b/, '/SO') : text,
    finalNote:g => { const n = hockeyShootout(hockeyGame(g))?.rounds.length; return n ? `${n} round${n === 1 ? '' : 's'}` : ''; },
    // The same columns and three stars in both leagues. Line combinations and scratches are the NHL's; the PWHL's box
    // score comes from its Game Center, with a team that has no lines left out
    box:{
      teams:(g, teams) => g.league === 'pwhl' ? teams.filter(team => team.statistics?.some(group => group.athletes?.length)) : teams,
      groups:(g, groups) => g.league === 'nhl' ? nhlMergeSkaters(groups) : groups,
      columns:(g, gp) => nhlBox(gp),
      title:(g, gp) => NHL_GROUP[gp.name],
      star:(g, a) => g.state === 'post' ? nhlStarMap(g)[String(a.athlete?.id)] : null,
      tag:(g, a) => { const d = hockeyDecision(hockeyGame(g), g.state === 'post'), id = String(a.athlete?.id);
        return !d ? null : d.win?.id === id ? 'W' : d.loss?.id === id ? (d.ot ? 'OTL' : 'L') : null; },
      top:g => nhlThreeStars(g),
      end:g => g.league === 'nhl' ? nhlLinesBox(g) + nhlScratchNote(g) : '',
    },
    teamStats:{ afterRow:(g, st, a, h) => st.name === 'shotsTotal' ? nhlShotPeriodRows(g, a, h) : '' },
    periodLabel:(n, g) => n <= 3 ? `P${n}` : nhlPerLabel(n, g),
    lineScore:{ regulation:3, extraLabel:(i, regs, g) => nhlPerLabel(i + 1, g) },
    // The NHL: one a game, logged as a stoppage ("Timeout - Home"; the away side as Away or Visitor)
    timeoutsLeft:(g, c, side) => {
      if (g.league !== 'nhl') return null;
      const re = new RegExp(`^timeout\\s*-\\s*(${side === 'away' ? 'away|visitor' : 'home'})$`, 'i');
      return { left:(hockeyGame(g)?.plays || []).some(p => re.test(p.text.trim())) ? 0 : 1, max:1 };
    },
    // Shots on goal under the clock, like the timeouts: away · SOG · home
    heroStats:g => {
      const n = c => (orderedTeams(g).find(t => String(t?.team?.id) === String(c?.team?.id))?.statistics || []).find(s => s.name === 'shotsTotal')?.displayValue
        ?? (g.league === 'nhl' ? nhlShotsByPeriod(g)?.[c === g.away ? 'away' : 'home'].total : null);
      const a = n(g.away), h = n(g.home);
      if (a == null || h == null) return '';
      const label = `Shots on goal: ${g.away?.team?.abbreviation} ${a}, ${g.home?.team?.abbreviation} ${h}`;
      return `<div class="tol sog" title="${esc(label)}" aria-label="${esc(label)}"><b class="num">${esc(a)}</b><span>SOG</span><b class="num">${esc(h)}</b></div>`;
    },
    breakLabel:g => nhlIntermissionLabel(g),
    liveBadges:g => nhlPPBadge(g) + nhlEmptyNetBadge(g),
    periodEnded:(g, detail) => g.league === 'nhl' && /^end (?:of )?(?:regulation|ot|overtime|shootout)\b/i.test(detail),
    // The NHL: over at the end of regulation or overtime with the score apart; a regular-season shootout always ends it
    decidedFinal:({ league, a, h, ended, period, seasonType }) => {
      if (league !== 'nhl' || !ended || period < 3) return '';
      if (a === h && !(period >= 5 && seasonType !== 3)) return '';
      return period > 3 ? (period >= 5 && seasonType !== 3 ? 'Final/SO' : 'Final/OT') : 'Final';
    },
    // the NHL's (the PWHL has no player stats from ESPN)
    overviewLeaders:[['team', 'points', 'Points'], ['team', 'goals', 'Goals'], ['team', 'assists', 'Assists']],
    streakCandidates:(league, players) => [...nhlScorers(players).slice(0, 8).map((p, i) => ({ p, rank:i + 1 })), ...nhlGoaliesWithGames(players).map(p => ({ p, goalie:true }))],
    streakRows:(log, c) => nhlStreaksFor(log, c.goalie, c.rank),
    // NHL: values and league ranks from every team's season stats (1st = best; for allowed, against and PIM, 1st = fewest)
    teamTiles:({ team, S, O, pp, v, d, fix, add, tiles }) => {
      const lg = team.nhlL, me = lg?.[String(team.id)];
      const gp = v(S, 'general', 'games'), own = me || {
        gpg:v(S, 'offensive', 'goals') / gp, gaa:v(S, 'defensive', 'avgGoalsAgainst'), diff:v(S, 'offensive', 'goals') - v(S, 'defensive', 'goalsAgainst'),
        spg:v(S, 'offensive', 'shotsTotal') / gp, sapg:v(S, 'defensive', 'shotsAgainst') / gp, sh:v(S, 'offensive', 'shootingPct'), sv:v(S, 'defensive', 'savePct'),
        pp:v(S, 'offensive', 'powerPlayPct'), pk:v(S, 'defensive', 'penaltyKillPct'), fo:v(S, 'offensive', 'faceoffPercent'), pim:v(S, 'penalties', 'penaltyMinutes') / gp };
      const t = (label, k, value, tip = '') => { if (value != null && value !== '' && !/NaN|undefined/.test(String(value))) tiles.push({ label, value, tip, rk:nhlRank(lg, team.id, k) }); };
      t('Goals / game', 'gpg', fix(own.gpg, 2));
      t('Allowed / game', 'gaa', fix(own.gaa, 2));
      t('Goal diff', 'diff', own.diff == null || !isFinite(own.diff) ? null : (own.diff > 0 ? '+' : '') + Math.round(own.diff));
      t('Shots / game', 'spg', fix(own.spg, 1));
      t('Shots against / game', 'sapg', fix(own.sapg, 1));
      t('Shooting %', 'sh', fix(own.sh, 1));
      t('Save %', 'sv', own.sv == null || !isFinite(own.sv) ? null : own.sv.toFixed(3).replace(/^0/, ''));
      t('Power play %', 'pp', fix(own.pp, 1));
      t('Penalty kill %', 'pk', fix(own.pk, 1));
      t('Faceoff %', 'fo', fix(own.fo, 1));
      t('PIM / game', 'pim', fix(own.pim, 1), 'Penalty minutes per game; ranked from fewest');
    },
    // NHL player pages (the PWHL's players come from its own feed)
    playerBox:{
      played:(league, vals, some) => league !== 'nhl' || !/^0+(?::0+)?$/.test(vals.timeOnIce) || some(['goals', 'assists', 'penaltyMinutes']),
      derived:(league, { count, put, pctFrom }) => {
        if (league !== 'nhl') return;
        const goals = count('goals'), assists = count('assists');
        if (goals != null && assists != null) put('points', 'PTS', goals + assists);
        pctFrom('shootingPct', 'SPCT', goals, count('shotsTotal'));
      },
    },
    playerStreaks:(league, { games, has, add }) => {
      if (league !== 'nhl') return;
      games = games.filter(g => !/^0+(?::0+)?$/.test(g.st.timeOnIcePerGame)); // dressed, no ice time
      if (has('gameStarted')) {
        const starts = games.filter(g => Number(g.st.gameStarted) === 1).map(g => {
          const win = g.st.wins;
          const result = /^[01]$/.test(win) ? (Number(win) ? 'W' : '') : g.result;
          return { ...g, result };
        });
        add(starts, nhlStreaksFor(starts, true));
      } else add(games, nhlStreaksFor(games, false));
    },
  },
  soccer: {
    key:'soccer',
    game:g => soccerGame(g),
    playsTab:(g, live) => soccerPlaysTab(g, live),
    scoringSummary:g => soccerScoringSummary(g),
    lastPlays:(g, n) => (soccerGame(g)?.plays || []).slice(-n).reverse(),
    playRow:(g, p) => soccerPlayRow(g, p),
    playIds:(s, league) => soccerGame({ s, league }).plays.map(p => p.id),
    breakStop:(g, L) => soccerBreak(g, soccerGame(g), L),
    boxLabel:'Lineups',
    teamStreaks:(league, id, finals, refresh, active) => soccerOverviewStreaks(league, id, finals, refresh, active),
    playerBox:{ fromRosters:true },
    box:{ own:g => soccerBox(g) },
    lineScore:{ regulation:2, extraLabel:i => i === 2 ? 'ET1' : i === 3 ? 'ET2' : 'PK' },
    teamStats:{ own:(g, a, h, vars) => soccerTeamStats(g, a, h, vars) },
    cardForm:true,
    loadTeamStats:(team, active) => loadSoccerStats(team, active),
    teamStatsPage:team => renderSoccerStats(team),
    playerStreaks:(league, { games, add }) => add(games, soccerAppearanceStreaks(games.map(g => ({ goals:PX_N(g, 'totalGoals'), assists:PX_N(g, 'goalAssists') })))),
    gamecastLive:g => [soccerInsights(g)],
    summaryTop:g => [soccerInsights(g)],
  },
  baseball: {
    key:'baseball',
    game:g => baseballGame(g),
    playsTab:(g, live) => baseballPlaysTab(g, live),
    scoringSummary:g => baseballScoringSummary(g),
    lastPlays:(g, n) => (baseballGame(g)?.plays || []).filter(baseballListed).slice(-n).reverse(),
    playRow:(g, p) => baseballPlayRow(g, p),
    playIds:(s, league) => baseballGame({ s, league }).plays.map(p => p.id),
    breakStop:(g, L) => baseballBreak(g, baseballGame(g), L),
    playPeriod:p => p.inning,
    periodLabel:n => ordinal(n), chartPeriodLabels:false,
    lineScore:{ regulation:9, extraLabel:i => String(i + 1), hitsErrors:true },
    pxStreakRoles:top => [...top('batting', 'plateAppearances', 9, 'bat'), ...top('pitching', 'gamesStarted', 5, 'sp')], // the lineup, the rotation
    // over after the 9th or later with the score apart, or mid-inning with the home team ahead ("Final/10" in extras)
    decidedFinal:({ a, h, period, detail }) => {
      const inning = Number(detail.match(/(\d+)(?:st|nd|rd|th)/)?.[1]) || period;
      if (inning < 9 || a === h) return '';
      if (/^end\b/i.test(detail) || (/^mid/i.test(detail) && h > a)) return inning > 9 ? `Final/${inning}` : 'Final';
      return '';
    },
    gamecastLive:g => [mlbDiamond(g), baseInsights(g), pxStreaks(g)],
    summaryTop:g => [baseInsights(g)],
    summaryEnd:g => [pxStreaks(g)],
    ...PLAYER_STREAKS,
    insightPlayers:g => baseInsightRows(g).filter(r => r.value >= r.min).map(r => r.id),
    overviewLeaders:[['batting', 'homeRuns', 'Home runs'], ['batting', 'RBIs', 'RBIs'], ['pitching', 'strikeouts', 'Strikeouts']],
    playerBox:{
      // his batting or pitching line, whichever his log is; without a log, the first group he's in
      skipGroup:(group, { baseballGroup, filled }) => baseballGroup ? group.type !== baseballGroup : filled,
      played:(league, vals, some, player) => some(['atBats', 'walks', 'runs', 'hits', 'pitches', 'fullInnings.partInnings']) || !!player.atBats?.length,
    },
    playerStreaks:(league, { games, has, add, addRole }) => {
      if (has('innings')) {
        // A recorded 0.0 innings can still be an outing, even when pitch and batter counts are absent.
        const outings = games.filter(g => num(g.st.innings) != null || PX_N(g, 'battersFaced') > 0 || PX_N(g, 'pitches') > 0);
        add(outings, pitchingStreaks(outings));
      }
      if (has('atBats')) addRole('bat');
    },
    teamTiles:({ S, O, pp, v, d, fix, add, tiles }) => {
      const g = v(S, 'batting', 'teamGamesPlayed');
      add('Runs / game', fix(v(S, 'batting', 'runs') / g, 2));
      add('Allowed / game', fix(v(S, 'pitching', 'runs') / g, 2));
      add('AVG / OBP / SLG', [d(S, 'batting', 'avg'), d(S, 'batting', 'onBasePct'), d(S, 'batting', 'slugAvg')].every(Boolean) ? `${d(S, 'batting', 'avg')} / ${d(S, 'batting', 'onBasePct')} / ${d(S, 'batting', 'slugAvg')}` : null);
      add('OPS', d(S, 'batting', 'OPS'));
      add('Home runs', d(S, 'batting', 'homeRuns'));
      add('Stolen bases', d(S, 'batting', 'stolenBases'));
      add('ERA', d(S, 'pitching', 'ERA'));
      add('WHIP', d(S, 'pitching', 'WHIP'));
      add('K / 9', d(S, 'pitching', 'strikeoutsPerNineInnings'));
      add('Fielding %', d(S, 'fielding', 'fieldingPct'));
    },
    liveSituation:true,
  },
};
for (const a of Object.values(SPORT_ADAPTERS)) Object.setPrototypeOf(a, SPORT_DEFAULTS);
// The adapter for a league (SPORT in config.js names each league's family), or null for a league without one
const sportOf = league => SPORT_ADAPTERS[SPORT[league]] || null;
// For pages that draw every league: a league without an adapter gets the defaults
const sportOrDefaults = league => sportOf(league) || SPORT_DEFAULTS;
