/* ---------- Team page ---------- */
// Logo/name link to a team page. Inside a card (which is itself a link), a span with data-team is used instead of <a>.
function teamLink(league, team, inner, asSpan=false){
  const id = team?.id;
  if (!id) return inner;
  const label = `Open ${team.displayName || team.name || team.abbreviation || 'team'} team page`;
  return asSpan
    ? `<span class="tlink" role="link" tabindex="0" data-team="${esc(league)}/${esc(id)}" aria-label="${esc(label)}">${inner}</span>`
    : `<a class="tlink" href="#/t/${esc(league)}/${esc(id)}" aria-label="${esc(label)}">${inner}</a>`;
}
/* The team page's state. `tview` is the page on screen; showTeam replaces it with a copy on every load, so a slow load
   can't write into a newer one. Only the page's own drivers use it: showTeam, renderTeam's check, the click handlers
   (wireTeam, which act on the page as it is now), the timers and the router. Loaders and renderers are given the page
   (`team`), or its overview, which carries its own league and id. */
let tview = { league:null, id:null, tab:'schedule', season:null, info:null, sched:null, stats:null, players:null,
                statSeason:null, stype:2, rmode:'season', nba:null, l10:null, cat:null, sort:null, allCols:false, note:'' };

// Curated player columns: "name" or "name:Label". Derived columns start with "=".
const PLAYER_COLS = {
  basketball:{ game:['gamesPlayed:GP','avgMinutes:MIN','avgPoints:PTS','avgRebounds:REB','avgAssists:AST','avgSteals:STL','avgBlocks:BLK','avgTurnovers:TO','fieldGoalPct:FG%','threePointFieldGoalPct:3P%','freeThrowPct:FT%','avgThreePointFieldGoalsMade:3PM','=ts:TS%','=efg:eFG%'] },
  football:{
    passing:['gamesPlayed:GP','completions:CMP','passingAttempts:ATT','completionPct:CMP%','passingYards:YDS','yardsPerPassAttempt:Y/A','=anya:ANY/A','passingTouchdowns:TD','interceptions:INT','sacks:SACK','QBRating:RTG','adjQBR:QBR'],
    rushing:['gamesPlayed:GP','rushingAttempts:CAR','rushingYards:YDS','yardsPerRushAttempt:AVG','rushingTouchdowns:TD','longRushing:LNG','rushingBigPlays:BIG','rushingFirstDowns:1D','rushingFumblesLost:FL'],
    receiving:['gamesPlayed:GP','receptions:REC','receivingTargets:TGT','=catch:CATCH%','receivingYards:YDS','yardsPerReception:Y/R','=ypt:Y/TGT','receivingTouchdowns:TD','longReception:LNG','receivingYardsAfterCatch:YAC','receivingFirstDowns:1D'],
    defensive:['gamesPlayed:GP','totalTackles:TOT','soloTackles:SOLO','sacks:SACK','tacklesForLoss:TFL','stuffs:STF','passesDefended:PD','interceptions:INT','fumblesForced:FF','fumblesRecovered:FR'],
    kicking:['fieldGoalsMade:FGM','fieldGoalAttempts:FGA','fieldGoalPct:FG%','longFieldGoalMade:LNG','fieldGoalsMade50:50+','extraPointsMade:XPM','extraPointAttempts:XPA','totalKickingPoints:PTS'],
    punting:['punts:PUNTS','puntYards:YDS','grossAvgPuntYards:AVG','netAvgPuntYards:NET','puntsInside20:IN20','touchbacks:TB','longPunt:LNG'],
    returning:['kickReturns:KR','kickReturnYards:KR YDS','yardsPerKickReturn:KR AVG','kickReturnTouchdowns:KR TD','puntReturns:PR','puntReturnYards:PR YDS','yardsPerPuntReturn:PR AVG','puntReturnTouchdowns:PR TD'],
    scoring:['totalTouchdowns:TD','rushingTouchdowns:RUSH TD','receivingTouchdowns:REC TD','returnTouchdowns:RET TD','fieldGoals:FG','kickExtraPoints:XP','totalTwoPointConvs:2PT','totalPoints:PTS'],
  },
  baseball:{
    batting:['gamesPlayed:G','plateAppearances:PA','atBats:AB','runs:R','hits:H','doubles:2B','homeRuns:HR','RBIs:RBI','stolenBases:SB','walks:BB','strikeouts:SO','avg:AVG','onBasePct:OBP','slugAvg:SLG','OPS:OPS','isolatedPower:ISO','WARBR:WAR'],
    pitching:['gamesPlayed:G','gamesStarted:GS','wins:W','losses:L','saves:SV','holds:HLD','innings:IP','ERA:ERA','WHIP:WHIP','strikeouts:K','walks:BB','strikeoutsPerNineInnings:K/9','opponentAvg:OBA','homeRuns:HR','WARBR:WAR'],
    fielding:['gamesPlayed:G','fullInningsPlayed:INN','totalChances:TC','putouts:PO','assists:A','errors:E','doublePlays:DP','fieldingPct:FPCT','defWARBR:dWAR'],
  },
  hockey:{
    team:['games:GP','goals:G','assists:A','points:PTS','plusMinus:+/-','powerPlayGoals:PPG','shortHandedGoals:SHG','gameWinningGoals:GWG','shotsTotal:S','shootingPct:S%','timeOnIcePerGame:TOI/G','faceoffPercent:FO%','penaltyMinutes:PIM'],
    goalkeeping:['games:GP','wins:W','losses:L','overtimeLosses:OTL','avgGoalsAgainst:GAA','savePct:SV%','saves:SV','shotsAgainst:SA','goalsAgainst:GA','timeOnIce:TOI'],
  },
};
const DERIVED = {
  ts:{ need:['points','fieldGoalsAttempted','freeThrowsAttempted'], f:(s) => s.points / (2 * (s.fieldGoalsAttempted + 0.44 * s.freeThrowsAttempted)), fmt:v => (v*100).toFixed(1), tip:'True shooting %: points per shooting possession' },
  efg:{ need:['fieldGoalsMade','threePointFieldGoalsMade','fieldGoalsAttempted'], f:(s) => (s.fieldGoalsMade + 0.5 * s.threePointFieldGoalsMade) / s.fieldGoalsAttempted, fmt:v => (v*100).toFixed(1), tip:'Effective FG%: counts a 3 as 1.5 makes' },
  anya:{ need:['passingYards','passingTouchdowns','interceptions','sackYardsLost','passingAttempts','sacks'], f:(s) => (s.passingYards + 20*s.passingTouchdowns - 45*s.interceptions - s.sackYardsLost) / (s.passingAttempts + s.sacks), fmt:v => v.toFixed(2), tip:'Adjusted net yards per attempt: credits TDs, penalizes INTs and sacks' },
  catch:{ need:['receptions','receivingTargets'], f:(s) => s.receptions / s.receivingTargets, fmt:v => (v*100).toFixed(1), tip:'Catch rate: receptions per target' },
  ypt:{ need:['receivingYards','receivingTargets'], f:(s) => s.receivingYards / s.receivingTargets, fmt:v => v.toFixed(1), tip:'Yards per target' },
};
const CAT_LABEL = { team:'Skaters', goalkeeping:'Goalies', game:'Players', passing:'Passing', rushing:'Rushing', receiving:'Receiving', defensive:'Defense', kicking:'Kicking', punting:'Punting', returning:'Returns', scoring:'Scoring', batting:'Batting', pitching:'Pitching', fielding:'Fielding' };
const LOWER_BETTER = /^(ERA|WHIP|walks|losses|errors|interceptions|avgTurnovers|turnovers|opponentAvg|rushingFumblesLost|sacks|avgGoalsAgainst|goalsAgainst|overtimeLosses)$/;

function seasonLabel(league, y){ return leagueOf(league).splitSeason ? `${y-1}–${String(y).slice(2)}` : String(y); }

async function showTeam(league, id, tab, refresh = false){
  const active = beginPageLoad();
  const fresh = tview.league !== league || tview.id !== id;
  const team = tview = { ...tview, tab:tab || 'schedule' };
  if (team.l10?.loading || !team.stats) team.l10 = null;
  if (fresh) Object.assign(team, { league, id, altColor:undefined, schedCurrent:null, statCurrent:null, season:null, info:null, sched:null, stats:null, players:null, statSeason:null, stype:2, nba:null, l10:null, cat:null, sort:null, allCols:false, note:'',
    stand:null, standSeason:null, standCurrent:null, standNote:'', nhlL:null, showAll:null, overview:null, rookieLeadersOpen:false, roster:null, header:null });
  if (!team.info) $('#app').innerHTML = `<a class="back" href="#/">← All games</a><div class="loading">Loading team…</div>`;
  const base = `${API}/${SPORT[league]}/${league}/teams/${id}`;
  const maxAge = refresh ? 0 : SCHEDULE_MS;
  try {
    if (team.tab !== 'schedule' && team.tab !== 'overview' && (!team.info || team.info.overviewFallback)) {
      const primary = await teamSchedule(scheduleUrls(league, base)[0], id, maxAge);
      if (!active()) return;
      team.info = primary.value.team;
      if (!team.info?.id) throw new Error('team data unavailable');
    }
    if (team.tab === 'schedule') await loadTeamSchedule(team, base, maxAge, active, () => renderTeam(team));
    else if (team.tab === 'overview') await loadTeamOverview(team, base, maxAge, active);
    else if (team.tab === 'standings') await loadStandings(team, refresh);
    else if (team.tab === 'news') await loadNews();
    else if (team.tab === 'roster') await loadRoster(team, active);
    else if (sportOrDefaults(league).loadTeamStats) await sportOrDefaults(league).loadTeamStats(team, active);
    else if (leagueOf(league).seasonStats) await loadTeamStats(team, base, maxAge);
    if (!active() || (team.tab === 'overview' && document.hidden)) return;
    renderTeam(team);
    loadTeamHeader(team, base, maxAge, active);
    if ((team.tab === 'schedule' && team.schedDelayed) || (team.tab === 'standings' && team.standDelayed)
      || (team.tab === 'overview' && team.overview.delayed) || (team.tab === 'roster' && team.rosterDelayed)) {
      $('#updated').textContent = 'ESPN updates delayed';
    } else setUpdated();
    if (team.tab === 'stats' && team.ranksLoading) loadTeamRanks(team, active);
    const sched = team.tab === 'schedule' ? team.sched || [] : team.tab === 'overview'
      ? [...(team.overview.sched || []), ...(localBias ? (team.overview.watch || []).map(x => x.g) : [])] : [];
    // Live: every 30 seconds. A game later today: refresh at its start (at most 30 minutes away) so it turns live.
    const nextStart = Math.min(...sched.filter(g => g.state === 'pre' && isTodayGame(g)).map(g => g.date - Date.now()));
    if (sched.some(g => g.state === 'in')) schedule(() => showTeam(league, id, team.tab), 30e3);
    else if (nextStart < Infinity) schedule(() => showTeam(league, id, team.tab), Math.min(Math.max(nextStart, 30e3), 30*60e3));
    else if (team.tab === 'overview' && sched.some(g => g.state === 'post' && isTodayGame(g))) schedule(() => showTeam(league, id, team.tab), 5*60e3);
  } catch (e) {
    if (!active()) return;
    $('#app').innerHTML = `<a class="back" href="#/">← All games</a><div class="err">Couldn't load this team (${esc(e.message)}). Pull to refresh or tap ↻.</div>`;
  }
}
/* The header line under the team name, the same on every tab: record (with points where the league counts them), place
   in the standings, streak and the last five results. From the league standings and the team's schedule, both cached
   and shared with the rest of the app. */
function teamHeaderParts(team){
  const h = team.header || {}, t = team.info || {};
  const espn = leagueOf(team.league).espnTeamRecord, record = h.record || (espn ? t.recordSummary : '') || '';
  return [record, h.rank || (espn ? t.standingSummary : ''), h.streak, h.last5].filter(Boolean);
}
const teamHeaderLine = team => teamHeaderParts(team).join(' · ');
function lastFiveText(league, events, id){
  const games = scheduleRecentEvents(events, String(id)).sort((a, b) => Date.parse(b.gameDate) - Date.parse(a.gameDate))
    .filter((e, i, all) => all.findIndex(x => x.id === e.id) === i).slice(0, 5);
  if (games.length < 5) return '';
  const L = leagueOf(league);
  const otl = e => L.otPoint && e.gameResult === 'L' && /\b(\d*OT|SO)\b/.test(e.score);
  const n = f => games.filter(f).length, w = n(e => e.gameResult === 'W'), l = n(e => e.gameResult === 'L' && !otl(e));
  const o = n(otl), t = n(e => e.gameResult === 'T');
  return `Last 5: ${w}-${l}${L.otPoint ? `-${o}` : t || L.draws ? `-${t}` : ''}`;
}
const TEAM_HEADER_LAG_MS = 60e3;
async function loadTeamHeader(team, base, maxAge, active){
  const { league, id } = team;
  // A refresh asks ESPN for the standings again. The schedules come from the cache: the tab has just fetched them (and
  // fetches them fresh itself on a refresh), and other tabs share the app's 5-minute copies.
  const standings = age => getStandings(league, undefined, age).then(snap => standingsByTeam(league, snap.value).get(String(id)) || null);
  const age = maxAge === 0 ? 0 : maxAge === TEAM_HEADER_LAG_MS ? TEAM_HEADER_LAG_MS : STANDINGS_MS;
  const [stand, ...scheds] = await Promise.allSettled([standings(age), ...scheduleUrls(league, base).map(url => teamSchedule(url, id))]);
  if (!active() || team !== tview) return;
  const row = stand.status === 'fulfilled' ? stand.value : null;
  const events = scheds.flatMap(r => r.status === 'fulfilled' ? r.value?.value?.events || [] : []);
  // Standings lag a final: while they count fewer games than the regular-season schedule has finished, ask again each
  // minute (like the home cards)
  const finished = scheduleRecentEvents(scheds[0]?.status === 'fulfilled' ? scheds[0].value?.value?.events : [], String(id)).length;
  clearTimeout(team.headerTimer);
  if (row?.gp != null && row.gp < finished) team.headerTimer = setTimeout(() => {
    if (active() && team === tview && !document.hidden) loadTeamHeader(team, base, TEAM_HEADER_LAG_MS, active);
  }, TEAM_HEADER_LAG_MS);
  const header = { record:row?.record?.replace(', ', ' · ') || '', rank:row?.rank || '', streak:row?.streak || '', last5:lastFiveText(league, events, id) };
  if (JSON.stringify(header) === JSON.stringify(team.header || {})) return;
  team.header = header;
  const el = $('#app .team-hero .small');
  if (el) el.textContent = teamHeaderLine(team);
}
function pseudoTeam(info, league){
  return { key:'t' + info.id, label:info.shortDisplayName || info.name, league, sport:SPORT[league], abbr:(info.abbreviation || '').toLowerCase(),
           color:hexColor(info.color) || 'var(--accent)', id:String(info.id) };
}
// team: the page, or its overview (which keeps its own schedule); redraw draws the page either is on
async function loadTeamSchedule(team, base, maxAge, active, redraw, boardRequest){
  const { league, id, season, schedCurrent } = team;
  const current = !season || season === schedCurrent;
  const urls = scheduleUrls(league, base, current ? '' : `season=${season}`);
  let primary;
  const fetchSchedule = () => Promise.allSettled([
    ...urls.map((url, i) => current && i === 0 && primary ? primary : teamSchedule(url, id, maxAge)),
    ...(current ? [boardRequest || scoreboardSnapshot(league, maxAge ? SCOREBOARD_MS : 0)] : []),
  ]);
  // A manual refresh starts ESPN requests while the saved preview loads.
  const pending = maxAge === 0 ? fetchSchedule() : null;
  const restoringFinals = restoreFinals();
  if (!team.sched) {
    const [cached] = await Promise.all([savedSchedules(urls, id), restoringFinals]);
    if (!active()) return;
    team.info ||= cached.find(s => s?.value.team?.id)?.value.team;
    if (team.info && cached.some(Boolean)) {
      applyTeamSchedule(team, cached, null, current);
      redraw();
      $('#updated').textContent = 'Checking ESPN…';
    }
  }
  if (!pending && !team.info) {
    primary = await teamSchedule(scheduleUrls(league, base)[0], id, maxAge);
    if (!active()) return;
    team.info = primary.value.team;
    if (!team.info?.id) throw new Error('team data unavailable');
  }
  const [results] = await Promise.all([pending || fetchSchedule(), restoringFinals]);
  if (!active()) return;
  const snapshots = results.map(r => r.value);
  const board = current ? snapshots.pop() : null;
  if (current && snapshots[0]?.value.team?.id) team.info = snapshots[0].value.team;
  team.info ||= snapshots.find(s => s?.value.team?.id)?.value.team;
  if (!team.info?.id) {
    if (results[0].status === 'rejected') throw results[0].reason;
    throw new Error('team data unavailable');
  }
  applyTeamSchedule(team, snapshots, board, current);
  team.schedDelayed = results.some(r => r.status === 'rejected' || r.value.stale);
  fillPlayoffDetails([...team.sched.filter(g => g.state !== 'post'), ...team.sched.filter(g => g.state === 'post').slice(-10).reverse()],
    () => { if (active()) redraw(); });
  await refineTeamBay(team);
}
const refineTeamBay = team => refineBay((team?.sched || []).filter(g => g.state === 'pre' && g.date - Date.now() < 8*24*H));
function applyTeamSchedule(team, snapshots, board, current){
  const t = pseudoTeam(team.info, team.league);
  const events = new Map();
  const add = (e, snap, i) => {
    const id = String(e.id), existing = events.get(id);
    const g = observeGame(e, t, snap, i === 1);
    events.set(id, preferGame(existing, g));
  };
  const year = snapshots.map(s => s?.value.requestedSeason?.year || s?.value.season?.year).find(Boolean);
  snapshots.forEach((snap, i) => {
    for (const e of snap?.value.events || []) add(e, snap, i);
  });
  if (board) {
    const mine = e => (e.competitions?.[0]?.competitors || []).some(c => String(c.team?.id) === t.id);
    // Playoff matches can reach the scoreboard before the schedule.
    for (const e of board.value.events) if (events.has(String(e.id)) || mine(e)) add(e, board);
  }
  addSavedFinals(events, t, team.season || year);
  if (!snapshots.some(Boolean) && !events.size) throw new Error('schedule unavailable');
  if (current && year) team.schedCurrent = team.season = year;
  team.sched = [...events.values()].map(applyFinal).sort((a, b) => a.date - b.date);
}
