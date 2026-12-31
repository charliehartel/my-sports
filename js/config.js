/* ---------- Config: your teams ---------- */
// Each view is a set of teams. Cleveland is the default; open ?view=bayarea, ?view=chicago and so on (or the bayarea/ and chicago/ folders) for the others.
// news:true shows the news feed collected by scripts/news.mjs (its TEAMS list must include the view's team keys).
const VIEWS = {
  cleveland: { name:'Cleveland', local:'Cleveland-area', news:true, teams:[
    { key:'cavs',      label:'Cavaliers', league:'nba', sport:'basketball', abbr:'cle', id:'5', color:'var(--cavs)' },
    { key:'browns',    label:'Browns',    league:'nfl', sport:'football',   abbr:'cle', id:'5', color:'var(--browns)' },
    { key:'guardians', label:'Guardians', league:'mlb', sport:'baseball',   abbr:'cle', id:'5', color:'var(--guardians)' },
  ]},
  bayarea: { name:'Bay Area', local:'Bay Area', news:true, teams:[
    { key:'warriors',  label:'Warriors',  league:'nba', sport:'basketball', abbr:'gs',  id:'9',  color:'var(--warriors)' },
    { key:'niners',    label:'49ers',     league:'nfl', sport:'football',   abbr:'sf',  id:'25', color:'var(--niners)' },
    { key:'giants',    label:'Giants',    league:'mlb', sport:'baseball',   abbr:'sf',  id:'26', color:'var(--giants)' },
    { key:'sharks',    label:'Sharks',    league:'nhl', sport:'hockey',     abbr:'sj',  id:'18', color:'var(--sharks)' },
    { key:'sealions',  label:'Sea Lions', league:'pwhl', sport:'hockey',    abbr:'sj',  id:'135286', color:'var(--sealions)' },
    { key:'valkyries', label:'Valkyries', league:'wnba', sport:'basketball', abbr:'gs',  id:'129689', color:'var(--valkyries)' },
    { key:'stanford',  label:'Stanford',  league:'college-football', sport:'football', abbr:'stan', id:'24', color:'var(--stanford)' },
    { key:'earthquakes', label:'Earthquakes', league:'usa.1', sport:'soccer', abbr:'sj', id:'191', color:'var(--earthquakes)' },
  ]},
  chicago: { name:'Chicago', local:'Chicago', news:true, teams:[
    { key:'bulls',     label:'Bulls',     league:'nba', sport:'basketball', abbr:'chi', id:'4',  color:'var(--bulls)' },
    { key:'bears',     label:'Bears',     league:'nfl', sport:'football',   abbr:'chi', id:'3',  color:'var(--bears)' },
    { key:'whitesox',  label:'White Sox', league:'mlb', sport:'baseball',   abbr:'chw', id:'4',  color:'var(--whitesox)' },
    { key:'cubs',      label:'Cubs',      league:'mlb', sport:'baseball',   abbr:'chc', id:'16', color:'var(--cubs)' },
    { key:'blackhawks', label:'Blackhawks', league:'nhl', sport:'hockey',   abbr:'chi', id:'4',  color:'var(--blackhawks)' },
    { key:'fire',      label:'Fire',      league:'usa.1', sport:'soccer',   abbr:'chi', id:'182', color:'var(--fire)' },
    { key:'sky',       label:'Sky',       league:'wnba', sport:'basketball', abbr:'chi', id:'19', color:'var(--sky)' },
    { key:'stars',     label:'Stars',     league:'usa.nwsl', sport:'soccer', abbr:'chi', id:'15360', color:'var(--stars)' },
  ]},
  nyccool: { name:'NYC Cool', local:'New York', news:true, teams:[
    { key:'mets',      label:'Mets',      league:'mlb', sport:'baseball',   abbr:'nym', id:'21', color:'var(--mets)' },
    { key:'nygiants',  label:'Giants',    league:'nfl', sport:'football',   abbr:'nyg', id:'19', color:'var(--nygiants)' },
    { key:'knicks',    label:'Knicks',    league:'nba', sport:'basketball', abbr:'ny',  id:'18', color:'var(--knicks)' },
  ]},
  nyclame: { name:'NYC Lame', local:'New York', news:true, teams:[
    { key:'yankees',   label:'Yankees',   league:'mlb', sport:'baseball',   abbr:'nyy', id:'10', color:'var(--yankees)' },
    { key:'jets',      label:'Jets',      league:'nfl', sport:'football',   abbr:'nyj', id:'20', color:'var(--jets)' },
    { key:'knicks',    label:'Knicks',    league:'nba', sport:'basketball', abbr:'ny',  id:'18', color:'var(--knicks)' },
  ]},
};
const VIEW_KEY = Object.hasOwn(VIEWS, new URLSearchParams(location.search).get('view')) ? new URLSearchParams(location.search).get('view') : 'cleveland';
const VIEW = VIEWS[VIEW_KEY];
const TEAMS = VIEW.teams;
const TEAM_REGIONS = new Map();
for (const { local, teams } of Object.values(VIEWS)) for (const team of teams) {
  const key = `${team.league}:${team.id}`;
  if (!TEAM_REGIONS.has(key)) TEAM_REGIONS.set(key, new Set());
  TEAM_REGIONS.get(key).add(local);
}
function regionMatchup(league, awayId, homeId){
  const away = TEAM_REGIONS.get(`${league}:${awayId}`), home = TEAM_REGIONS.get(`${league}:${homeId}`);
  if (!away || !home || [...away].some(region => home.has(region))) return '';
  return `<span class="region-matchup">${esc([...away].join(' / '))} vs ${esc([...home].join(' / '))}</span>`;
}
const APP_NAME = 'My Sports';
// The page title names the region; the app name and home-screen icon are the same for every region.
document.title = `${APP_NAME} · ${VIEW.name}`;
// Header title is a selector; choosing another view reloads the page with ?view=… (Cleveland is the plain address).
(() => {
  const sel = document.getElementById('view');
  sel.innerHTML = Object.entries(VIEWS).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
  sel.value = VIEW_KEY;
  sel.onchange = () => { location.href = `${location.pathname}${sel.value === 'cleveland' ? '' : `?view=${sel.value}`}#/`; };
})();
document.querySelector('.brand .dot').style.background = `linear-gradient(135deg,${TEAMS.map(t => t.color).join(',')})`;
const API = 'https://site.api.espn.com/apis/site/v2/sports';
const SPORT = { nba:'basketball', wnba:'basketball', nfl:'football', 'college-football':'football', mlb:'baseball', nhl:'hockey', pwhl:'hockey', 'usa.1':'soccer', 'usa.nwsl':'soccer' };
// Game and team pages treat the WNBA like the NBA and college football like the NFL (same data shapes)
const FAMILY = { wnba:'nba', 'college-football':'nfl' };
const fam = league => FAMILY[league] || league;
const LEAGUE_LABEL = { 'college-football':'NCAAF', 'usa.1':'MLS', 'usa.nwsl':'NWSL' };
/* Each league's rules: what differs by league rather than by sport (the NHL and PWHL are both hockey, with different
   points and playoffs). Sport adapters (js/sports.js) cover the game pages; this covers standings and races.
   standing:  'points' (hockey, soccer: tables by points) or 'record' (by win percentage)
   order:     the standings sort: 'record' (the default), 'pwhl', 'nwsl', 'soccer', or 'espn' (keep ESPN's order)
   playoffs:  the format, for the standings page's cut lines and the team overview's playoff race
     divisionCut:[n, label]          the top n of each division are in (NHL 3, MLB and NFL 1: the division lead)
     wildCard:{ spots, label, short } then the next best in the conference, from every division (NHL, MLB)
     scope:'conference'|'league'|'division', cuts:[[n, label, short]…]   a ranked table and its cut lines: the label
                                     for the team overview's race, the short one for the standings page
     seeding:'divisionWinners'       without ESPN's seeds, division winners rank first (NFL)
     tableName:'group'               the race table is named for the conference, not the division (PWHL)
   rivalGap:  how far back (in games, or points) another team can be and still count as a rival in the race
   gap:       'conference' to measure games back by conference record (college football)
   conferenceWord: the standings page's middle view
   cols:      the standings table's columns: [ESPN stat name (or _gb, _ptspct), header]
   clinch:    ESPN's clinch letters
   Results and records:
   draws:     games can end level (soccer: W-L-D, "D")
   otPoint:   an overtime or shootout loss is its own column and earns a point (hockey: W-L-OTL, "OT"/"SO" results)
   otWins:    overtime and shootout wins are their own column too (PWHL: W-OTW-OTL-L)
   winPoints: points for a win, where standings use points (NHL 2; PWHL, soccer 3)
   typeOneIsRegular: ESPN's season type 1 is the regular season, not the preseason (soccer)
   The team overview:
   article:   false: no "the" before a team's name ("Stanford", not "the Stanford")
   rankings:  AP rankings decide upsets (college football)
   upsetMinGames: games each team needs before records can make a result an upset (8 unless set)
   injuries:  false: ESPN lists no injuries
   overview:  'players' (season leaders and player streaks, the default), 'team' (team season stats; soccer) or null
   rookieWatch: the NHL's rookie rankings (from its own API)
   The player page:
   contracts: ESPN has contracts for this league's players; undrafted: a player with no draft line is "Undrafted"
   rankBoard: league ranks come from ESPN's leaderboards, by stat name: { player page stat: leaderboard category }
              (the other leagues' ranks come with the player's own stats or his team's)
   boardOnly: only the leaderboards: no team stats to rank among teammates (soccer: the leaderboard gives team ranks)
   qualifiedRates: rate stats rank only among qualified players (MLB's batting average, ERA…)
   Other pages:
   espnGroups: ESPN's group filter for scoreboards and stats (college football: '80', FBS)
   overallRecord: a team's record is ESPN's overall summary (college football), not wins and losses from the standings
   ties:      games can end tied without being draws (NFL: "T")
   splitSeason: seasons span two years ("2026–27": NBA, hockey)
   seasonStats: false: no season stats from ESPN (no Stats tabs)
   espnTeamRecord: false: ESPN's team record and standing summaries aren't reliable (PWHL: the header uses the standings)
   standingsBySeason: false: don't ask ESPN for a season's standings by year (PWHL)
   statsFamily: the league page's stats family where it isn't the sport's ('college': leader lists and sorts)
   logoDir:   team logos filed by id under this folder ('ncaa', 'soccer') rather than by abbreviation under the league
   leagueRanks: the Team Stats tab ranks a team among the league ('nbaStats': ESPN's NBA stats; 'nhlApi': the NHL's API)
   officialRoster: { teamId: { name, url } } where ESPN has no roster
   The game page:
   schoolNames: teams by school ("Stanford", not "Stanford Cardinal"), on one line
   oneLineNames: names on one line, not city over nickname (soccer clubs)
   postseason: { label, playoffRound } the label over a postseason game, unless its round matches playoffRound
              ("Postseason" for a bowl, "Playoffs" for the College Football Playoff); "Playoffs" without it
   timeouts:  { perGame, lastQuarterMax } basketball's allowance ("TOL" in the header)
   glossary:  which league's stat definitions it shares (the WNBA the NBA's, college football the NFL's)
   rankNeedsGames: a team that hasn't played isn't ranked in the header's "5th in …" (ESPN lists the PWHL's teams before)
   gamecastAtStart: a game that starts while its Pregame tab is open moves to Gamecast (PWHL: its preview empties)
   gameCenter: the game page's data comes from the league's own Game Center as well as ESPN (PWHL)
   shootoutRounds: a hockey shootout's rounds before sudden death, if not 3 (PWHL: 5)
   jailbreak: a shorthanded goal ends the penalty (PWHL)
   watchLink: where to find broadcasts when ESPN lists none
   careerMilestones: false: no career milestones in the preview (college careers are short; baseball's aren't kept) */
const LEAGUES = {
  nba:{ standing:'record', rivalGap:3, contracts:true, undrafted:true, splitSeason:true, leagueRanks:'nbaStats',
    timeouts:{ perGame:7, lastQuarterMax:4 },
    playoffs:{ scope:'conference', cuts:[[6, 'Direct playoff spot', 'Playoffs'], [10, 'Play-in spot', 'Play-in']] },
    cols:[['wins','W'],['losses','L'],['winPercent','PCT'],['_gb','GB'],['Home','HOME'],['Road','ROAD'],['vs. Conf.','CONF'],['Last Ten Games','L10'],['streak','STRK'],['differential','DIFF']],
    clinch:{ x:'clinched playoffs', y:'clinched division', z:'clinched top seed in conference', '*':'clinched best record in league', pb:'clinched play-in', pi:'clinched play-in', e:'eliminated' } },
  wnba:{ standing:'record', rivalGap:3, timeouts:{ perGame:5 }, glossary:'nba',
    rankBoard:{ avgPoints:'pointsPerGame', avgRebounds:'reboundsPerGame', avgAssists:'assistsPerGame', avgSteals:'stealsPerGame',
      avgBlocks:'blocksPerGame', fieldGoalPct:'fieldGoalPercentage', freeThrowPct:'FreeThrowPct', avgMinutes:'minutesPerGame' },
    playoffs:{ scope:'league', cuts:[[8, 'Playoff spot', 'Playoffs']] },
    cols:[['wins','W'],['losses','L'],['winPercent','PCT'],['_gb','GB'],['Home','HOME'],['Road','ROAD'],['vs. Conf.','CONF'],['Last Ten Games','L10'],['streak','STRK'],['differential','DIFF']] },
  nfl:{ standing:'record', rivalGap:1.5, upsetMinGames:5, contracts:true, undrafted:true, ties:true,
    playoffs:{ divisionCut:[1, 'Division lead'], scope:'conference', cuts:[[7, 'Playoff spot', 'Playoffs']], seeding:'divisionWinners' },
    cols:[['wins','W'],['losses','L'],['ties','T'],['winPercent','PCT'],['Home','HOME'],['Road','AWAY'],['divisionRecord','DIV'],['vs. Conf.','CONF'],['pointsFor','PF'],['pointsAgainst','PA'],['differential','DIFF'],['streak','STRK']],
    clinch:{ x:'clinched playoffs', y:'clinched wild card', z:'clinched division', '*':'clinched top seed and bye', e:'eliminated' } },
  'college-football':{ standing:'record', order:'espn', rivalGap:1.5, gap:'conference', playoffs:null,
    article:false, rankings:true, upsetMinGames:5, injuries:false, espnGroups:'80', overallRecord:true, statsFamily:'college', logoDir:'ncaa',
    schoolNames:true, glossary:'nfl', careerMilestones:false, postseason:{ label:'Postseason', playoffRound:/\bCFP\b|College Football Playoff/i },
    rankBoard:Object.fromEntries(['passingYards', 'rushingYards', 'receivingYards', 'passingTouchdowns', 'rushingTouchdowns',
      'receivingTouchdowns', 'receptions', 'totalTackles'].map(k => [k, k])),
    cols:[['vs. Conf.','CONF'],['overall','OVERALL'],['Home','HOME'],['Away','AWAY'],['pointsFor','PF'],['pointsAgainst','PA'],['streak','STRK']] },
  mlb:{ standing:'record', rivalGap:3, conferenceWord:'League', qualifiedRates:true, careerMilestones:false,
    playoffs:{ divisionCut:[1, 'Division lead'], wildCard:{ spots:3, label:'Wild-card spot', short:'Wild card' }, scope:'conference', cuts:[[6, 'Playoff spot', 'Playoffs']] },
    cols:[['wins','W'],['losses','L'],['winPercent','PCT'],['_gb','GB'],['Home','HOME'],['Road','AWAY'],['Last Ten Games','L10'],['streak','STRK'],['pointsFor','RS'],['pointsAgainst','RA'],['pointDifferential','DIFF']],
    clinch:{ x:'clinched division', y:'clinched wild card', z:'clinched playoffs', w:'clinched wild card', '*':'clinched best record / home field', e:'eliminated' } },
  nhl:{ standing:'points', rivalGap:4, conferenceWord:'Wild card', otPoint:true, winPoints:2, rookieWatch:true, splitSeason:true, leagueRanks:'nhlApi',
    playoffs:{ divisionCut:[3, 'Division playoff spot'], wildCard:{ spots:2, label:'Wild-card spot', short:'Wild card' } },
    cols:[['gamesPlayed','GP'],['wins','W'],['losses','L'],['otLosses','OTL'],['points','PTS'],['_ptspct','P%'],['regWins','RW'],['rotWins','ROW'],['pointsFor','GF'],['pointsAgainst','GA'],['pointDifferential','DIFF'],['Home','HOME'],['Road','AWAY'],['Last Ten Games','L10'],['streak','STRK']],
    clinch:{ x:'clinched playoffs', y:'clinched division', z:'clinched conference', p:"clinched Presidents' Trophy", '*':"clinched Presidents' Trophy", e:'eliminated' } },
  pwhl:{ standing:'points', order:'pwhl', shootoutRounds:5, jailbreak:true, rivalGap:6, otPoint:true, otWins:true, winPoints:3, injuries:false, overview:null,
    splitSeason:true, seasonStats:false, espnTeamRecord:false, standingsBySeason:false,
    rankNeedsGames:true, gamecastAtStart:true, gameCenter:true, watchLink:{ text:'PWHL broadcast listings', url:'https://www.thepwhl.com/en/where-to-watch' },
    officialRoster:{ 135286:{ name:'Sea Lions', url:'https://www.thepwhl.com/en/stats/roster/13/10?league=1' } },
    playoffs:{ scope:'division', cuts:[[4, 'Playoff spot', 'Playoffs']], tableName:'group' },
    cols:[['gamesPlayed','GP'],['wins','W'],['otWins','OTW'],['otLosses','OTL'],['losses','L'],['points','PTS'],['pointsFor','GF'],['pointsAgainst','GA'],['pointDifferential','DIFF'],['streak','STRK']] },
  'usa.1':{ standing:'points', order:'soccer', rivalGap:6, draws:true, winPoints:3, typeOneIsRegular:true, article:false, injuries:false, overview:'team', logoDir:'soccer', oneLineNames:true,
    rankBoard:{ totalGoals:'goals', goalAssists:'assists', totalShots:'totalShots', shotsOnTarget:'shotsOnTarget', saves:'saves' }, boardOnly:true,
    playoffs:{ scope:'division', cuts:[[7, 'Direct playoff spot', 'Playoffs'], [9, 'Wild-card spot', 'Wild card']] },
    cols:[['gamesPlayed','GP'],['wins','W'],['losses','L'],['ties','D'],['points','PTS'],['pointsFor','GF'],['pointsAgainst','GA'],['pointDifferential','GD']] },
  'usa.nwsl':{ standing:'points', order:'nwsl', rivalGap:6, draws:true, winPoints:3, typeOneIsRegular:true, article:false, injuries:false, overview:'team', logoDir:'soccer', oneLineNames:true,
    rankBoard:{ totalGoals:'goals', goalAssists:'assists', totalShots:'totalShots', shotsOnTarget:'shotsOnTarget', saves:'saves' }, boardOnly:true,
    playoffs:{ scope:'division', cuts:[[8, 'Playoff spot', 'Playoffs']] },
    cols:[['gamesPlayed','GP'],['wins','W'],['losses','L'],['ties','D'],['points','PTS'],['pointsFor','GF'],['pointsAgainst','GA'],['pointDifferential','GD']] },
};
// A league's rules with the defaults filled in
const LEAGUE_DEFAULTS = { standing:'record', rivalGap:3, playoffs:null, cols:[], article:true, upsetMinGames:8, injuries:true, overview:'players',
  seasonStats:true, espnTeamRecord:true, standingsBySeason:true, careerMilestones:true };
const leagueRules = Object.fromEntries(Object.entries(LEAGUES).map(([k, v]) => [k, { ...LEAGUE_DEFAULTS, ...v }]));
const leagueOf = league => leagueRules[league] || LEAGUE_DEFAULTS;
const isSoccer = league => SPORT[league] === 'soccer';
const isHockey = league => SPORT[league] === 'hockey';
const usesNumericTeamId = league => league === 'college-football' || league === 'pwhl' || isSoccer(league);
const teamPathId = t => usesNumericTeamId(t.league) ? t.id : t.abbr;
// Team schedule addresses: regular season, then playoffs. ESPN's soccer schedule takes no season type and holds both.
function scheduleUrls(league, teamBase, extra = ''){
  if (isSoccer(league)) return [`${teamBase}/schedule${extra ? '?' + extra : ''}`];
  return [2, 3].map(st => `${teamBase}/schedule?seasontype=${st}${extra ? '&' + extra : ''}`);
}
const leagueLabel = league => (LEAGUE_LABEL[league] || league).toUpperCase();
const H = 3600e3;
