/* ---------- Leagues: the side menu and league pages ----------
   The ☰ button opens a menu on the left listing every league. A league page (#/l/{league}/{tab}) has four tabs:
   - Schedule: the league scoreboard for a day (a week in football), with the previous and next game day or week
   - Standings: the same tables as a team page, without a team highlighted
   - Team Stats and Player Stats: every team, and every qualified player, sortable, in ESPN's stat categories plus
     advanced stats calculated from them (formulas in ADVANCED; each column's tooltip says how)
   Every request goes through snapshotJSON (readSnapshot + cachedResponse): shared, reused while fresh, and a failed
   refresh keeps the last good answer and says ESPN is delayed. */

// Menu order: the big four, then the rest.
const LEAGUE_MENU = [
  ['nfl', 'NFL', 'Football'], ['nba', 'NBA', 'Basketball'], ['nhl', 'NHL', 'Hockey'], ['mlb', 'MLB', 'Baseball'],
  ['wnba', 'WNBA', 'Basketball'], ['pwhl', 'PWHL', 'Hockey'], ['college-football', 'College Football', 'Football'], ['usa.1', 'MLS', 'Soccer'], ['usa.nwsl', 'NWSL', 'Soccer'],
];
// Each league's colors (main, accent) and ESPN logo, for the ☰ menu and the league page banner.
const ESPN_LEAGUE_LOGO = path => `https://a.espncdn.com/${path}.png`;
const LEAGUE_BRAND = {
  nfl:['#013369', '#D50A0A', 'i/teamlogos/leagues/500/nfl'],
  nba:['#1D428A', '#C8102E', 'i/teamlogos/leagues/500/nba'],
  nhl:['#111111', '#A2AAAD', 'i/teamlogos/leagues/500/nhl'],
  mlb:['#041E42', '#BF0D3E', 'i/teamlogos/leagues/500/mlb'],
  wnba:['#C2410C', '#111111', 'i/teamlogos/leagues/500/wnba'],
  pwhl:['#33166B', '#B39DFF', 'i/teamlogos/leagues/500/pwhl'],
  'college-football':['#0B3B75', '#7FB2E5', 'redesign/assets/img/icons/NCAASports_Football'],
  'usa.1':['#001F5B', '#E31B23', 'i/leaguelogos/soccer/500/19'],
  'usa.nwsl':['#0A1F44', '#00A9E0', 'i/leaguelogos/soccer/500/2323'],
};
const leagueStyle = league => { const b = LEAGUE_BRAND[league]; return b ? `--lc:${b[0]};--lc2:${b[1]}` : ''; };
const leagueLogo = (league, cls) => LEAGUE_BRAND[league] ? img(ESPN_LEAGUE_LOGO(LEAGUE_BRAND[league][2]), cls, '') : `<span class="${cls}"></span>`;
const LEAGUE_TABS = [['schedule', 'Schedule'], ['standings', 'Standings'], ['teams', 'Team Stats', 'Teams'], ['players', 'Player Stats', 'Players']];
const isStatsTab = tab => tab === 'teams' || tab === 'players';
const leagueName = league => LEAGUE_MENU.find(x => x[0] === league)?.[1] || leagueLabel(league);
const isWeekly = league => SPORT[league] === 'football';
const LEAGUE_BOARD_MS = 60e3, LEAGUE_STATS_MS = 30 * 60e3, LEAGUE_TABLE_ROWS = 50;
const leagueCaches = { board:new Map(), players:new Map(), teams:new Map(), soccer:new Map() };
// The league page's state. `lview` is the page on screen (showLeague and the router use it); loaders and renderers are
// given the page (`lv`).
let lview = {};

/* ----- Side menu ----- */
function setupLeagueMenu(){
  const btn = $('#menu-btn'), drawer = $('#drawer'), scrim = $('#scrim');
  $('#league-list').innerHTML = `<li><a href="#/" data-home><img class="lbadge" src="icon-180.png" alt=""><span class="lname">My teams</span></a></li>` + LEAGUE_MENU.map(([key, name, sport]) =>
    `<li><a href="#/l/${key}" data-league="${key}" style="${leagueStyle(key)}">${leagueLogo(key, 'lbadge')}<span class="lname">${esc(name)}</span><span class="dsport">${esc(sport)}</span></a></li>`).join('')
    + `<li class="drawer-foot"><a href="#/changelog" data-changelog><span class="lbadge lbadge-icon" aria-hidden="true">${CHANGELOG_ICON}</span><span class="lname">Change log</span></a></li>`;
  const setOpen = open => {
    drawer.classList.toggle('open', open);
    scrim.classList.toggle('open', open);
    drawer.inert = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) {
      const r = currentRoute();
      drawer.querySelectorAll('a').forEach(a => a.setAttribute('aria-current', String(r.name === 'league' ? a.dataset.league === r.league : r.name === 'changelog' ? a.hasAttribute('data-changelog') : r.name === 'home' && a.hasAttribute('data-home'))));
      (drawer.querySelector('[aria-current="true"]') || drawer.querySelector('a')).focus();
    }
  };
  drawer.inert = true;
  btn.onclick = () => setOpen(!drawer.classList.contains('open'));
  scrim.onclick = () => setOpen(false);
  $('#drawer-close').onclick = () => { setOpen(false); btn.focus(); };
  drawer.addEventListener('click', e => { if (e.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawer.classList.contains('open')) { setOpen(false); btn.focus(); } });
}

/* ----- Page ----- */
async function showLeague(league, tab, refresh = false){
  const active = beginPageLoad();
  if (lview.league !== league) lview = { league, who:'players', cat:null, sort:null, all:false };
  const lv = lview;
  if (isStatsTab(tab) && lv.who !== tab) Object.assign(lv, { who:tab, cat:null, sort:null, all:false });
  lv.tab = tab;
  if (!lv.rendered) $('#app').innerHTML = `${leagueHead(lv)}<div class="loading">Loading…</div>`;
  try {
    if (tab === 'standings') { if (refresh) lv.stand = null; await loadStandings(lv, refresh); }
    else if (isStatsTab(tab)) { if (leagueOf(league).seasonStats) await loadLeagueStats(lv, refresh); }
    else await loadLeagueBoard(lv, refresh);
    if (!active()) return;
    renderLeague(lv);
    const delayed = tab === 'standings' ? lv.standDelayed : isStatsTab(tab) ? lv.statsDelayed : lv.board?.stale;
    if (delayed) $('#updated').textContent = 'ESPN updates delayed'; else setUpdated();
    if (tab === 'schedule') {
      const board = lv.board;
      const boardActive = () => active() && lv.board === board;
      const redraw = () => { if (boardActive()) renderLeague(lv); };
      fillCardStandings(board.games, { active:boardActive, redraw, includeSoccerForm:false }).then(changed => { if (changed) redraw(); });
      if (board.games.some(g => g.state === 'in')) schedule(() => showLeague(league, tab, true), 30e3);
    }
  } catch (e) {
    if (!active()) return;
    $('#app').innerHTML = `${leagueHead(lv)}<div class="err">Couldn't load ${esc(leagueName(league))} ${esc(tab)} (${esc(e.message)}). Pull to refresh or tap ↻.</div>`;
  }
}
function leagueHead(lv){
  document.title = `${leagueName(lv.league)} · ${APP_NAME}`;
  return `<a class="back" href="#/">← All games</a>
    <div class="league-hero" style="${leagueStyle(lv.league)}">${leagueLogo(lv.league, 'lhlogo')}<div><div class="tname">${esc(leagueName(lv.league))}</div>
      <div class="small">${esc(LEAGUE_MENU.find(x => x[0] === lv.league)?.[2] || '')}</div></div></div>
    <div class="tabs fit" role="tablist">${LEAGUE_TABS.filter(([k]) => leagueOf(lv.league).seasonStats || !isStatsTab(k)).map(([k, label, short]) =>
      `<a class="tab" role="tab" href="#/l/${esc(lv.league)}/${k}" aria-selected="${lv.tab === k}">${short ? `<span data-short="${short}">${label}</span>` : label}</a>`).join('')}</div>`;
}
function renderLeague(lv){
  const body = lv.tab === 'standings' ? renderStandings(lv) : isStatsTab(lv.tab)
    ? !leagueOf(lv.league).seasonStats ? '<div class="empty">Season stats are unavailable.</div>' : renderLeagueStats(lv) : renderLeagueBoard(lv);
  $('#app').innerHTML = leagueHead(lv) + body;
  lv.rendered = true;
  wireLeague(lv);
}
function wireLeague(lv){
  const app = $('#app'), again = () => showLeague(lv.league, lv.tab);
  app.querySelectorAll('[data-lnav]').forEach(b => b.onclick = () => {
    const [kind, a, w] = b.dataset.lnav.split(':');
    if (kind === 'day') { lv.day = a || null; lv.week = null; } else { lv.week = a ? { type:a, week:w } : null; lv.day = null; }
    again();
  });
  app.querySelectorAll('[data-sview]').forEach(b => b.onclick = () => { lv.sview = b.dataset.sview; store.set('standView', lv.sview); renderLeague(lv); });
  app.querySelectorAll('[data-season]').forEach(s => s.onchange = () => { lv.standSeason = Number(s.value); lv.stand = null; again(); });
  app.querySelectorAll('[data-lcat]').forEach(b => b.onclick = () => { lv.cat = b.dataset.lcat; lv.sort = null; lv.all = false; again(); });
  app.querySelectorAll('[data-lsort]').forEach(b => b.onclick = () => {
    const k = b.dataset.lsort, col = leagueColumns(lv).find(c => c.key === k);
    lv.sort = lv.sort?.key === k ? { key:k, dir:lv.sort.dir === 'desc' ? 'asc' : 'desc' } : { key:k, dir:k === '_name' || col?.low ? 'asc' : 'desc' };
    renderLeague(lv);
  });
  app.querySelectorAll('[data-lall]').forEach(b => b.onclick = () => { lv.all = true; renderLeague(lv); });
}

/* ----- Schedule ----- */
const ymd = s => s.replace(/-/g, '');
function leagueBoardUrl(lv){
  const q = new URLSearchParams();
  if (leagueOf(lv.league).espnGroups) q.set('groups', leagueOf(lv.league).espnGroups);
  if (lv.day) q.set('dates', lv.day);
  if (lv.week) { q.set('seasontype', lv.week.type); q.set('week', lv.week.week); }
  const qs = q.toString();
  return `${API}/${SPORT[lv.league]}/${lv.league}/scoreboard${qs ? '?' + qs : ''}`;
}
// Previous and next game day (or week) from ESPN's calendar, and a label for the one shown. Pure.
function boardNav(league, data, requested){
  const cal = data?.leagues?.[0]?.calendar || [];
  if (isWeekly(league)) {
    const weeks = cal.filter(s => Array.isArray(s.entries)).flatMap(s => s.entries.map(e => ({ type:String(s.value), week:String(e.value), label:e.label || e.alternateLabel || '' })));
    const type = String(data?.season?.type ?? ''), week = String(data?.week?.number ?? '');
    const i = weeks.findIndex(w => w.type === type && w.week === week);
    return { kind:'week', label:weeks[i]?.label || (week ? `Week ${week}` : ''), prev:i > 0 ? weeks[i - 1] : null, next:i >= 0 && i < weeks.length - 1 ? weeks[i + 1] : null };
  }
  // daily leagues: ESPN lists the game days (US dates at 07:00 or 08:00 UTC)
  const lg = data?.leagues?.[0];
  const days = [...new Set(cal.filter(x => typeof x === 'string').map(x => x.slice(0, 10)))].sort();
  const cur = requested ? `${requested.slice(0, 4)}-${requested.slice(4, 6)}-${requested.slice(6, 8)}` : data?.day?.date || '';
  let prev = days.filter(d => d < cur).pop(), next = days.find(d => d > cur);
  if (lg?.calendarIsWhitelist === false && cur) {
    // the calendar is just the season's first and last day: step one day at a time inside it
    const step = n => { const d = new Date(cur + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const [lo, hi] = [days[0], days[days.length - 1]];
    prev = !lo || step(-1) >= lo ? step(-1) : null; next = !hi || step(1) <= hi ? step(1) : null;
  }
  return { kind:'day', cur, label:cur ? fmtDay(new Date(cur + 'T12:00:00')) : '', prev:prev ? { day:ymd(prev) } : null, next:next ? { day:ymd(next) } : null };
}
async function loadLeagueBoard(lv, refresh){
  const snap = await snapshotJSON(leagueCaches.board, leagueBoardUrl(lv), refresh ? 0 : LEAGUE_BOARD_MS);
  const t = { league:lv.league, color:'var(--accent)', key:'league:' + lv.league };
  lv.board = { games:(snap.value?.events || []).map(e => norm(e, t)).sort((a, b) => a.date - b.date), nav:boardNav(lv.league, snap.value, lv.day), stale:!!snap.stale };
}
function renderLeagueBoard(lv){
  const { games, nav } = lv.board;
  const btn = (to, text) => !to ? `<button class="chip" disabled>${text}</button>`
    : `<button class="chip" data-lnav="${to.day ? `day:${to.day}` : `week:${to.type}:${to.week}`}">${text}</button>`;
  const today = nav.kind === 'day' && lv.day ? `<button class="chip" data-lnav="day:">Today</button>` : '';
  const bar = `<div class="toolbar boardnav">${btn(nav.prev, nav.kind === 'week' ? '← Previous' : '← Previous day')}
    <b class="boardlabel">${esc(nav.label)}</b>${btn(nav.next, nav.kind === 'week' ? 'Next →' : 'Next day →')}${today}</div>`;
  if (!games.length) return `${bar}<div class="empty">No games ${nav.kind === 'week' ? 'this week' : 'on this day'}.</div>`;
  // one section per day; a football week spans several
  const byDay = new Map();
  for (const g of games) { const k = g.date.toDateString(); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(g); }
  return bar + [...byDay.values()].map(list => section(sameDay(list[0].date, new Date()) ? `Today · ${fmtDay(list[0].date)}` : fmtDay(list[0].date), list, '')).join('');
}

/* ----- Stats ----- */
// The players' list for a category is ESPN's qualified list for its sort stat (passers for passing, and so on), so each
// category asks with its own sort. [category, sort stat, direction]
const PLAYER_SORT = {
  basketball:[['offensive', 'avgPoints'], ['general', 'avgRebounds'], ['defensive', 'avgSteals']],
  football:[['passing', 'passingYards'], ['rushing', 'rushingYards'], ['receiving', 'receivingYards'], ['defensive', 'totalTackles'],
    ['defensiveinterceptions', 'interceptions'], ['scoring', 'totalPoints'], ['kicking', 'fieldGoalsMade'], ['punting', 'puntYards'],
    ['returning', 'kickReturnYards'], ['general', 'fumblesForced']],
  college:[['passing', 'passingYards'], ['rushing', 'rushingYards'], ['receiving', 'receivingYards'], ['defensive', 'totalTackles'],
    ['defensiveInterceptions', 'interceptions'], ['kicking', 'fieldGoalsMade'], ['general', 'gamesPlayed']],
  hockey:[['offensive', 'points'], ['general', 'timeOnIcePerGame'], ['defensive', 'saves'], ['penalties', 'penaltyMinutes']],
  baseball:[['batting', 'avg'], ['pitching', 'ERA', 'asc'], ['fielding', 'fieldingPct']],
};
const sortFam = league => leagueOf(league).statsFamily || SPORT[league];
const CAT_NAMES = { offensive:'Offense', defensive:'Defense', general:'General', defensiveinterceptions:'Interceptions', differential:'Differential', miscellaneous:'Downs & penalties' };
const catName = (name, display) => CAT_NAMES[name] || String(display || name).replace(/^Own /, '').replace(/^\w/, c => c.toUpperCase());

// Advanced stats, calculated from ESPN's season numbers. Each: [key, label, tip, calc(v, rows), format, lower is better].
// v(key) reads a stat ("category.name"; "opp." for a team's opponents); rows is the whole list (for league averages).
const div = (a, b) => a == null || b == null || !b ? null : a / b;
const sum = (...xs) => xs.some(x => x == null) ? null : xs.reduce((a, b) => a + b, 0);
// Baseball innings: 6.1 and 6.2 mean 6⅓ and 6⅔
const innings = x => x == null ? null : Math.floor(x) + Math.round((x % 1) * 10) / 3;
const poss = (v, o = '') => sum(v(o + 'offensive.avgFieldGoalsAttempted'), -(v(o + 'offensive.avgOffensiveRebounds') ?? NaN), v(o + 'offensive.avgTurnovers'), 0.44 * (v(o + 'offensive.avgFreeThrowsAttempted') ?? NaN));
const ADVANCED = {
  basketball:{
    players:[{ name:'adv-shooting', label:'Advanced shooting', base:'offensive', cols:[
      ['ts', 'TS%', 'True shooting: points per shooting possession, PTS ÷ (2 × (FGA + 0.44 × FTA))', v => div(v('offensive.points'), 2 * sum(v('offensive.fieldGoalsAttempted'), 0.44 * v('offensive.freeThrowsAttempted'))), 'pct'],
      ['efg', 'eFG%', 'Effective field goal %: a three counts as 1.5 makes, (FGM + 0.5 × 3PM) ÷ FGA', v => div(sum(v('offensive.fieldGoalsMade'), 0.5 * v('offensive.threePointFieldGoalsMade')), v('offensive.fieldGoalsAttempted')), 'pct'],
      ['3par', '3PAr', 'Three-point attempt rate: 3PA ÷ FGA', v => div(v('offensive.threePointFieldGoalsAttempted'), v('offensive.fieldGoalsAttempted')), 'd3'],
      ['ftr', 'FTr', 'Free throw rate: FTA ÷ FGA', v => div(v('offensive.freeThrowsAttempted'), v('offensive.fieldGoalsAttempted')), 'd3'],
      ['pts36', 'PTS/36', 'Points per 36 minutes', v => div(36 * v('offensive.points'), v('general.minutes')), 'd1'],
    ] }, { name:'adv-playmaking', label:'Advanced playmaking', base:'offensive', cols:[
      ['astto', 'AST/TO', 'Assists per turnover', v => div(v('offensive.assists'), v('offensive.turnovers')), 'd2'],
      ['ast36', 'AST/36', 'Assists per 36 minutes', v => div(36 * v('offensive.assists'), v('general.minutes')), 'd1'],
      ['reb36', 'REB/36', 'Rebounds per 36 minutes', v => div(36 * v('general.rebounds'), v('general.minutes')), 'd1'],
      ['stk36', 'STL+BLK/36', 'Steals plus blocks per 36 minutes', v => div(36 * sum(v('defensive.steals'), v('defensive.blocks')), v('general.minutes')), 'd1'],
      ['to36', 'TO/36', 'Turnovers per 36 minutes', v => div(36 * v('offensive.turnovers'), v('general.minutes')), 'd1', true],
    ] }],
    teams:[{ name:'adv-ratings', label:'Advanced ratings', cols:[
      ['ortg', 'ORtg', 'Offensive rating: points scored per 100 possessions. Possessions = FGA − OREB + TO + 0.44 × FTA', v => div(100 * v('offensive.avgPoints'), poss(v)), 'd1'],
      ['drtg', 'DRtg', 'Defensive rating: points allowed per 100 opponent possessions', v => div(100 * v('opp.offensive.avgPoints'), poss(v, 'opp.')), 'd1', true],
      ['net', 'NET', 'Net rating: ORtg − DRtg', v => { const o = div(100 * v('offensive.avgPoints'), poss(v)), d = div(100 * v('opp.offensive.avgPoints'), poss(v, 'opp.')); return o == null || d == null ? null : o - d; }, 'd1'],
      ['pace', 'PACE', 'Possessions per game, the average of the team and its opponents', v => { const a = poss(v), b = poss(v, 'opp.'); return a == null || b == null ? null : (a + b) / 2; }, 'd1'],
      ['ts', 'TS%', 'True shooting: PTS ÷ (2 × (FGA + 0.44 × FTA))', v => div(v('offensive.avgPoints'), 2 * sum(v('offensive.avgFieldGoalsAttempted'), 0.44 * v('offensive.avgFreeThrowsAttempted'))), 'pct'],
      ['efg', 'eFG%', 'Effective field goal %: (FGM + 0.5 × 3PM) ÷ FGA', v => div(sum(v('offensive.avgFieldGoalsMade'), 0.5 * v('offensive.avgThreePointFieldGoalsMade')), v('offensive.avgFieldGoalsAttempted')), 'pct'],
      ['tov', 'TOV%', 'Turnovers per 100 possessions', v => div(100 * v('offensive.avgTurnovers'), poss(v)), 'd1', true],
      ['orb', 'OREB%', 'Offensive rebound %: OREB ÷ (OREB + opponent DREB)', v => div(v('offensive.avgOffensiveRebounds'), sum(v('offensive.avgOffensiveRebounds'), v('opp.defensive.avgDefensiveRebounds'))), 'pct'],
    ] }],
  },
  football:{
    players:[{ name:'adv-passing', label:'Advanced passing', base:'passing', min:['passing.passingAttempts', 100, 'pass attempts'], cols:[
      ['anya', 'ANY/A', 'Adjusted net yards per attempt: (YDS + 20 × TD − 45 × INT − sack yards) ÷ (ATT + sacks)', v => div(sum(v('passing.passingYards'), 20 * v('passing.passingTouchdowns'), -45 * v('passing.interceptions'), -v('passing.sackYardsLost')), sum(v('passing.passingAttempts'), v('passing.sacks'))), 'd2'],
      ['nya', 'NY/A', 'Net yards per attempt: (YDS − sack yards) ÷ (ATT + sacks)', v => div(sum(v('passing.passingYards'), -v('passing.sackYardsLost')), sum(v('passing.passingAttempts'), v('passing.sacks'))), 'd2'],
      ['tdp', 'TD%', 'Touchdown passes per attempt', v => div(v('passing.passingTouchdowns'), v('passing.passingAttempts')), 'pct'],
      ['intp', 'INT%', 'Interceptions per attempt', v => div(v('passing.interceptions'), v('passing.passingAttempts')), 'pct', true],
      ['sackp', 'SACK%', 'Sacks per dropback: sacks ÷ (ATT + sacks)', v => div(v('passing.sacks'), sum(v('passing.passingAttempts'), v('passing.sacks'))), 'pct', true],
    ] }, { name:'adv-rushing', label:'Advanced rushing', base:'rushing', min:['rushing.rushingAttempts', 40, 'carries'], cols:[
      ['fdp', '1D%', 'Carries that gain a first down', v => div(v('rushing.rushingFirstDowns'), v('rushing.rushingAttempts')), 'pct'],
      ['bigp', 'BIG%', 'Carries of 20 yards or more', v => div(v('rushing.rushingBigPlays'), v('rushing.rushingAttempts')), 'pct'],
      ['tdr', 'TD%', 'Touchdowns per carry', v => div(v('rushing.rushingTouchdowns'), v('rushing.rushingAttempts')), 'pct'],
      ['fumr', 'FUM%', 'Fumbles per carry', v => div(v('rushing.rushingFumbles'), v('rushing.rushingAttempts')), 'pct', true],
    ] }, { name:'adv-receiving', label:'Advanced receiving', base:'receiving', min:['receiving.receivingTargets', 20, 'targets'], cols:[
      ['catch', 'CATCH%', 'Receptions per target', v => div(v('receiving.receptions'), v('receiving.receivingTargets')), 'pct'],
      ['ypt', 'YDS/TGT', 'Yards per target', v => div(v('receiving.receivingYards'), v('receiving.receivingTargets')), 'd1'],
      ['yac', 'YAC/REC', 'Yards after the catch per reception', v => div(v('receiving.receivingYardsAfterCatch'), v('receiving.receptions')), 'd1'],
      ['fdrec', '1D%', 'Receptions that gain a first down', v => div(v('receiving.receivingFirstDowns'), v('receiving.receptions')), 'pct'],
      ['tdt', 'TD/TGT', 'Touchdowns per target', v => div(v('receiving.receivingTouchdowns'), v('receiving.receivingTargets')), 'pct'],
    ] }],
    teams:[{ name:'adv-efficiency', label:'Advanced efficiency', cols:[
      ['ppg', 'PTS/G', 'Points per game', v => v('passing.totalPointsPerGame'), 'd1'],
      ['ypp', 'YDS/PLAY', 'Yards per play: total yards ÷ (pass attempts + sacks + carries)', v => div(v('passing.totalYards'), sum(v('passing.passingAttempts'), v('passing.sacks'), v('rushing.rushingAttempts'))), 'd2'],
      ['anya', 'ANY/A', 'Adjusted net yards per pass attempt: (YDS + 20 × TD − 45 × INT − sack yards) ÷ (ATT + sacks)', v => div(sum(v('passing.passingYards'), 20 * v('passing.passingTouchdowns'), -45 * v('passing.interceptions'), -v('passing.sackYardsLost')), sum(v('passing.passingAttempts'), v('passing.sacks'))), 'd2'],
      ['passr', 'PASS%', 'Share of plays that are passes (attempts + sacks)', v => div(sum(v('passing.passingAttempts'), v('passing.sacks')), sum(v('passing.passingAttempts'), v('passing.sacks'), v('rushing.rushingAttempts'))), 'pct'],
      ['3d', '3D%', 'Third-down conversion rate', v => div(v('miscellaneous.thirdDownConvs'), v('miscellaneous.thirdDownAttempts')), 'pct'],
      ['4d', '4D%', 'Fourth-down conversion rate', v => div(v('miscellaneous.fourthDownConvs'), v('miscellaneous.fourthDownAttempts')), 'pct'],
      ['tod', 'TO DIFF', 'Takeaways − giveaways', v => v('miscellaneous.turnOverDifferential'), 'd0'],
      ['peny', 'PEN YDS/G', 'Penalty yards per game', v => div(v('miscellaneous.totalPenaltyYards'), v('general.gamesPlayed')), 'd1', true],
    ] }],
  },
  hockey:{
    players:[{ name:'adv-skaters', label:'Advanced skaters', base:'offensive', cols:[
      ['ppg', 'P/GP', 'Points per game', v => div(v('offensive.points'), v('general.games')), 'd2'],
      ['p60', 'P/60', 'Points per 60 minutes on ice', v => div(3600 * v('offensive.points'), v('general.timeOnIce')), 'd2'],
      ['g60', 'G/60', 'Goals per 60 minutes on ice', v => div(3600 * v('offensive.goals'), v('general.timeOnIce')), 'd2'],
      ['sog', 'S/GP', 'Shots per game', v => div(v('offensive.shotsTotal'), v('general.games')), 'd1'],
      ['ppp', 'PPP', 'Power-play points: PPG + PPA', v => sum(v('offensive.powerPlayGoals'), v('offensive.powerPlayAssists')), 'd0'],
    ] }, { name:'adv-goalies', label:'Advanced goalies', base:'defensive', cols:[
      // league save % from every goalie in the list
      ['gsaa', 'GSAA', 'Goals saved above average: shots against × (1 − league save %) − goals against', (v, rows) => {
        const sa = rows.reduce((a, r) => a + (r.vals['defensive.shotsAgainst']?.v || 0), 0), sv = rows.reduce((a, r) => a + (r.vals['defensive.saves']?.v || 0), 0);
        return sa && v('defensive.shotsAgainst') != null ? v('defensive.shotsAgainst') * (1 - sv / sa) - v('defensive.goalsAgainst') : null; }, 'd1'],
      ['sagp', 'SA/GP', 'Shots against per game', v => div(v('defensive.shotsAgainst'), v('general.games')), 'd1'],
      ['svp', 'SV%', 'Save percentage', v => v('defensive.savePct'), 'd3'],
    ] }],
    teams:[{ name:'adv-teams', label:'Advanced team rates', cols:[
      ['gfgp', 'GF/GP', 'Goals for per game', v => div(v('offensive.goals'), v('general.games')), 'd2'],
      ['gagp', 'GA/GP', 'Goals against per game', v => div(v('defensive.goalsAgainst'), v('general.games')), 'd2', true],
      ['gdgp', 'GD/GP', 'Goal differential per game', v => div(sum(v('offensive.goals'), -v('defensive.goalsAgainst')), v('general.games')), 'd2'],
      ['sf', 'SF%', 'Shot share: shots ÷ (shots + shots against)', v => div(v('offensive.shotsTotal'), sum(v('offensive.shotsTotal'), v('defensive.shotsAgainst'))), 'pct'],
      ['pdo', 'PDO', 'Shooting % + save % (×100); about 100 is average luck', v => { const sh = v('offensive.shootingPct'), sv = v('defensive.savePct'); return sh == null || sv == null ? null : (sh > 1 ? sh : sh * 100) + (sv > 1 ? sv : sv * 100); }, 'd1'],
      ['st', 'PP%+PK%', 'Special teams index: power play % + penalty kill %', v => sum(v('offensive.powerPlayPct'), v('defensive.penaltyKillPct')), 'd1'],
    ] }],
  },
  baseball:{
    players:[{ name:'adv-batting', label:'Advanced batting', base:'batting', cols:[
      ['iso', 'ISO', 'Isolated power: SLG − AVG', v => sum(v('batting.slugAvg'), -v('batting.avg')), 'd3'],
      ['bbk', 'BB/K', 'Walks per strikeout', v => div(v('batting.walks'), v('batting.strikeouts')), 'd2'],
      ['bbp', 'BB%', 'Walks ÷ (at-bats + walks); ESPN\'s league list has no hit-by-pitch or sacrifices, so this is close to, not exactly, BB%', v => div(v('batting.walks'), sum(v('batting.atBats'), v('batting.walks'))), 'pct'],
      ['kp', 'K%', 'Strikeouts ÷ (at-bats + walks), the same approximation', v => div(v('batting.strikeouts'), sum(v('batting.atBats'), v('batting.walks'))), 'pct', true],
      ['xbh', 'XBH', 'Extra-base hits: 2B + 3B + HR', v => sum(v('batting.doubles'), v('batting.triples'), v('batting.homeRuns')), 'd0'],
      ['abhr', 'AB/HR', 'At-bats per home run', v => div(v('batting.atBats'), v('batting.homeRuns')), 'd1', true],
    ] }, { name:'adv-pitching', label:'Advanced pitching', base:'pitching', cols:[
      ['fip', 'FIP', 'Fielding-independent pitching: (13 × HR + 3 × BB − 2 × K) ÷ IP + 3.10', v => { const ip = innings(v('pitching.innings')); return ip ? (13 * v('pitching.homeRuns') + 3 * v('pitching.walks') - 2 * v('pitching.strikeouts')) / ip + 3.1 : null; }, 'd2', true],
      ['kbb', 'K/BB', 'Strikeouts per walk', v => div(v('pitching.strikeouts'), v('pitching.walks')), 'd2'],
      ['k9', 'K/9', 'Strikeouts per nine innings', v => div(9 * v('pitching.strikeouts'), innings(v('pitching.innings'))), 'd1'],
      ['bb9', 'BB/9', 'Walks per nine innings', v => div(9 * v('pitching.walks'), innings(v('pitching.innings'))), 'd1', true],
      ['hr9', 'HR/9', 'Home runs per nine innings', v => div(9 * v('pitching.homeRuns'), innings(v('pitching.innings'))), 'd2', true],
      ['h9', 'H/9', 'Hits per nine innings', v => div(9 * v('pitching.hits'), innings(v('pitching.innings'))), 'd1', true],
    ] }],
    teams:[{ name:'adv-batting', label:'Advanced batting', cols:[
      ['rpg', 'R/G', 'Runs per game', v => div(v('batting.runs'), v('batting.gamesPlayed')), 'd2'],
      ['iso', 'ISO', 'Isolated power: SLG − AVG', v => sum(v('batting.slugAvg'), -v('batting.avg')), 'd3'],
      ['bbk', 'BB/K', 'Walks per strikeout', v => div(v('batting.walks'), v('batting.strikeouts')), 'd2'],
      ['hrg', 'HR/G', 'Home runs per game', v => div(v('batting.homeRuns'), v('batting.gamesPlayed')), 'd2'],
    ] }, { name:'adv-pitching', label:'Advanced pitching', cols:[
      ['fip', 'FIP', 'Fielding-independent pitching: (13 × HR + 3 × BB − 2 × K) ÷ IP + 3.10', v => { const ip = innings(v('pitching.innings')); return ip ? (13 * v('pitching.homeRuns') + 3 * v('pitching.walks') - 2 * v('pitching.strikeouts')) / ip + 3.1 : null; }, 'd2', true],
      ['kbb', 'K/BB', 'Strikeouts per walk', v => div(v('pitching.strikeouts'), v('pitching.walks')), 'd2'],
      ['k9', 'K/9', 'Strikeouts per nine innings', v => div(9 * v('pitching.strikeouts'), innings(v('pitching.innings'))), 'd1'],
      ['bb9', 'BB/9', 'Walks per nine innings', v => div(9 * v('pitching.walks'), innings(v('pitching.innings'))), 'd1', true],
      ['rag', 'RA/G', 'Earned runs allowed per game', v => div(v('pitching.earnedRuns'), v('pitching.gamesPlayed')), 'd2', true],
    ] }],
  },
  soccer:{
    players:[{ name:'adv-scoring', label:'Advanced scoring', base:'scoring', cols:[
      ['ga', 'G+A', 'Goals plus assists', v => sum(v('scoring.totalGoals'), v('scoring.goalAssists')), 'd0'],
      ['gapp', 'G/APP', 'Goals per appearance', v => div(v('scoring.totalGoals'), v('scoring.appearances')), 'd2'],
      ['aapp', 'A/APP', 'Assists per appearance', v => div(v('scoring.goalAssists'), v('scoring.appearances')), 'd2'],
      ['gaapp', '(G+A)/APP', 'Goals plus assists per appearance', v => div(sum(v('scoring.totalGoals'), v('scoring.goalAssists')), v('scoring.appearances')), 'd2'],
    ] }],
    teams:[{ name:'adv-table', label:'Advanced rates', cols:[
      ['ppg', 'PTS/GP', 'Points per game', v => div(v('table.points'), v('table.gamesPlayed')), 'd2'],
      ['gfgp', 'GF/GP', 'Goals for per game', v => div(v('table.pointsFor'), v('table.gamesPlayed')), 'd2'],
      ['gagp', 'GA/GP', 'Goals against per game', v => div(v('table.pointsAgainst'), v('table.gamesPlayed')), 'd2', true],
      ['gdgp', 'GD/GP', 'Goal differential per game', v => div(v('table.pointDifferential'), v('table.gamesPlayed')), 'd2'],
      ['winp', 'WIN%', 'Share of games won', v => div(v('table.wins'), v('table.gamesPlayed')), 'pct'],
    ] }],
  },
};
const FORMAT = { pct:x => (x * 100).toFixed(1), d0:x => String(Math.round(x)), d1:x => x.toFixed(1), d2:x => x.toFixed(2), d3:x => x.toFixed(3).replace(/^(-?)0\./, '$1.') };

// A label ESPN repeats within a category: different stats get a qualifier (kick vs punt returns, passing vs all yards);
// a per-game ("avg…") and season-total pair keeps the label on the per-game and adds "TOT" to the total. What still
// repeats after that is the same stat under another name (rebounds/totalRebounds) and is dropped by statDefs. Pure.
const LABEL_QUALIFIERS = [[/kickReturn/i, 'KR'], [/puntReturn/i, 'PR'], [/^passing/, 'PASS'], [/^receiving/, 'REC'], [/^adj/, 'ADJ']];
function repeatLabel(x, group){
  if (group.length < 2) return x.label;
  const q = LABEL_QUALIFIERS.find(([re]) => re.test(x.name));
  if (q) return `${q[1]} ${x.label}`;
  if (group.some(y => LABEL_QUALIFIERS.some(([re]) => re.test(y.name)))) return x.label;
  return group.some(y => /^avg/.test(y.name)) && !/^avg/.test(x.name) ? `${x.label} TOT` : x.label;
}
// ESPN's label where it's unclear on its own: hockey's power play and penalty kill are both "PCT"
const STAT_LABELS = { powerPlayPct:'PP%', penaltyKillPct:'PK%' };
// ESPN's stat definitions and one entry's categories → { "category.name": { v, d } }. Pure.
function statDefs(categories){
  const defs = [], seen = new Map();
  for (const c of categories || []) {
    if (!(c.names || []).length) continue; // a team's opponent categories repeat the one before, unnamed
    if (seen.has(c.name)) continue;
    const raw = c.names.map((n, i) => ({ name:n, key:`${c.name}.${n}`, label:STAT_LABELS[n] || c.labels?.[i] || n, tip:c.displayNames?.[i] || c.descriptions?.[i] || '' }))
      .filter((x, i, all) => all.findIndex(y => y.key === x.key) === i);
    const groups = {}; raw.forEach(x => (groups[x.label] ||= []).push(x));
    const used = new Set(), cols = raw.map(x => ({ ...x, label:repeatLabel(x, groups[x.label]) }))
      .filter(x => !used.has(x.label) && used.add(x.label)).map(({ key, label, tip }) => ({ key, label, tip }));
    seen.set(c.name, true);
    defs.push({ name:c.name, label:catName(c.name, c.displayName), cols });
  }
  return defs;
}
function entryValues(defsByName, categories){
  const vals = {}, count = {};
  for (const c of categories || []) {
    const n = count[c.name] = (count[c.name] || 0) + 1, prefix = n > 1 ? 'opp.' : ''; // teams: own first, then opponents
    const names = defsByName[c.name] || [];
    names.forEach((name, i) => {
      const k = `${prefix}${c.name}.${name}`;
      if (k in vals) return;
      const v = c.values?.[i];
      vals[k] = { v:typeof v === 'number' && Number.isFinite(v) ? v : num(c.totals?.[i]), d:c.totals?.[i] ?? (v == null ? '' : String(v)) };
    });
  }
  return vals;
}
// ESPN's byathlete / byteam reply → { defs, rows }. Pure.
function leagueStatTable(data, kind){
  const defs = statDefs(data?.categories);
  const byName = Object.fromEntries((data?.categories || []).filter(c => (c.names || []).length).map(c => [c.name, c.names]));
  const list = kind === 'teams' ? data?.teams : data?.athletes;
  const rows = (list || []).map(x => {
    const a = kind === 'teams' ? x.team : x.athlete;
    if (!a?.id) return null;
    return kind === 'teams'
      ? { id:String(a.id), name:a.displayName || a.name || '', short:a.shortDisplayName || a.name || a.abbreviation || '', team:a, vals:entryValues(byName, x.categories) }
      : { id:String(a.id), name:a.displayName || '', short:a.shortName || a.displayName || '', pos:a.position?.abbreviation || '',
          teamAbbr:a.teamShortName || '', teamId:a.teamId || '', vals:entryValues(byName, x.categories) };
  }).filter(Boolean);
  return { defs, rows, season:data?.requestedSeason?.displayName || '', seasonType:data?.requestedSeason?.type?.name || '' };
}
// Soccer: ESPN's goals and assists leaders, merged by player. Pure.
function soccerLeaders(data){
  const rows = new Map();
  for (const s of data?.stats || []) for (const l of s.leaders || []) {
    const a = l.athlete;
    if (!a?.id) continue;
    const r = rows.get(a.id) || { id:String(a.id), name:a.displayName || '', short:a.shortName || a.displayName || '', pos:'',
      teamAbbr:a.team?.abbreviation || '', teamId:a.team?.id || '', vals:{} };
    for (const x of a.statistics || []) r.vals[`scoring.${x.name}`] = { v:x.value, d:x.displayValue ?? String(x.value) };
    rows.set(a.id, r);
  }
  const cols = [['appearances', 'APP', 'Appearances'], ['totalGoals', 'G', 'Goals'], ['goalAssists', 'A', 'Assists']]
    .map(([n, label, tip]) => ({ key:`scoring.${n}`, label, tip }));
  return { defs:[{ name:'scoring', label:'Scoring', cols }], rows:[...rows.values()], season:data?.season?.displayName || '', seasonType:'' };
}
// College football: ESPN's league-wide player list has no numbers for college players, so the players come from its
// leader lists (the top 50 in each of 13 stats, each with a full season line), kept to FBS teams. The columns per category:
const CFB_COLS = {
  passing:['completions', 'passingAttempts', 'completionPct', 'passingYards', 'yardsPerPassAttempt', 'passingTouchdowns', 'interceptions', 'sacks', 'QBRating'],
  rushing:['rushingAttempts', 'rushingYards', 'yardsPerRushAttempt', 'rushingTouchdowns', 'longRushing', 'rushingFirstDowns', 'rushingBigPlays'],
  receiving:['receptions', 'receivingTargets', 'receivingYards', 'yardsPerReception', 'receivingTouchdowns', 'longReception', 'receivingYardsAfterCatch', 'receivingFirstDowns'],
  defensive:['totalTackles', 'soloTackles', 'assistTackles', 'sacks', 'tacklesForLoss', 'passesDefended', 'QBHits'],
  defensiveInterceptions:['interceptions', 'interceptionYards', 'interceptionTouchdowns'],
  kicking:['fieldGoalsMade', 'fieldGoalAttempts', 'fieldGoalPct', 'longFieldGoalMade', 'extraPointsMade', 'extraPointAttempts', 'kickoffs', 'touchbacks'],
};
function collegeLeaders(data, fbs){
  const rows = new Map(), labels = {};
  for (const cat of data?.stats?.categories || []) for (const l of cat.leaders || []) {
    const a = l.athlete, team = l.team || a?.team;
    if (!a?.id || (fbs && !fbs.has(String(team?.id)))) continue;
    if (rows.has(a.id)) continue;
    const vals = {};
    for (const c of l.statistics?.splits?.categories || []) for (const x of c.stats || []) {
      vals[`${c.name}.${x.name}`] = { v:x.value, d:x.displayValue ?? String(x.value) };
      labels[`${c.name}.${x.name}`] ||= { label:x.abbreviation || x.shortDisplayName || x.name, tip:x.displayName || x.description || '' };
    }
    rows.set(a.id, { id:String(a.id), name:a.displayName || '', short:a.shortName || a.displayName || '', pos:'',
      teamAbbr:team?.abbreviation || '', teamId:team?.id || '', vals });
  }
  const defs = [['general', 'General', ['gamesPlayed']], ...Object.entries(CFB_COLS).map(([k, cols]) => [k, catName(k.toLowerCase()), cols])]
    .map(([name, label, cols]) => ({ name, label, cols:cols.filter(n => labels[`${name}.${n}`]).map(n => ({ key:`${name}.${n}`, ...labels[`${name}.${n}`] })) }));
  return { defs, rows:[...rows.values()], season:data?.season?.displayName || '', seasonType:'' };
}
// Soccer teams: the league table's numbers. Pure.
function soccerTeamTable(stand){
  const entries = (stand?.children || []).flatMap(c => [...(c.standings?.entries || []), ...(c.children || []).flatMap(d => d.standings?.entries || [])]);
  const cols = [['gamesPlayed', 'GP'], ['wins', 'W'], ['ties', 'D'], ['losses', 'L'], ['points', 'PTS'], ['pointsFor', 'GF'], ['pointsAgainst', 'GA'], ['pointDifferential', 'GD']]
    .map(([n, label]) => ({ key:`table.${n}`, label, tip:'' }));
  const seen = new Set();
  const rows = entries.filter(e => e.team?.id && !seen.has(e.team.id) && seen.add(e.team.id)).map(e => {
    const vals = {};
    for (const s of e.stats || []) if (!(`table.${s.name}` in vals)) vals[`table.${s.name}`] = { v:s.value, d:s.displayValue ?? String(s.value ?? '') };
    return { id:String(e.team.id), name:e.team.displayName || '', short:e.team.shortDisplayName || e.team.name || '', team:e.team, vals };
  });
  return { defs:[{ name:'table', label:'Table', cols }], rows, season:stand?.season?.displayName || stand?.name || '', seasonType:'' };
}

// ESPN returns at most 1,000 players a page (asking for more returns its default 25): fetch any further pages, in parallel.
const STATS_PAGE = 1000;
async function allPages(url){
  const first = await getJSON(url);
  const pages = Math.min(first?.pagination?.pages || 1, 5);
  if (pages <= 1) return first;
  const rest = await Promise.all(Array.from({ length:pages - 1 }, (_, i) => getJSON(`${url}&page=${i + 2}`)));
  return { ...first, athletes:[...(first.athletes || []), ...rest.flatMap(d => d?.athletes || [])] };
}
// The categories offered for players or teams: ESPN's, in PLAYER_SORT order for players, then the advanced ones.
function leagueCats(lv){
  const fam = SPORT[lv.league], sf = sortFam(lv.league), tbl = lv.stats?.[lv.who];
  const std = (tbl?.defs || []).map(d => ({ name:d.name, label:d.label }));
  if (lv.who === 'players' && PLAYER_SORT[sf]) {
    const order = PLAYER_SORT[sf].map(x => x[0]);
    std.sort((a, b) => (order.indexOf(a.name) + 1 || 99) - (order.indexOf(b.name) + 1 || 99));
  }
  const adv = (ADVANCED[fam]?.[lv.who] || []).filter(a => !a.base || std.some(s => s.name === a.base)).map(a => ({ name:a.name, label:a.label, adv:a }));
  return [...std, ...adv];
}
const leagueCat = lv => { const cats = leagueCats(lv); return cats.find(c => c.name === lv.cat) || cats[0]; };
// The category whose ESPN list the players come from (an advanced category uses its base's)
function playerSortFor(lv){
  const fam = SPORT[lv.league], sf = sortFam(lv.league), cat = lv.cat || PLAYER_SORT[sf]?.[0]?.[0];
  const base = ADVANCED[fam]?.players.find(a => a.name === cat)?.base || cat;
  const s = PLAYER_SORT[sf]?.find(x => x[0] === base) || PLAYER_SORT[sf]?.[0];
  return s ? `${s[0]}.${s[1]}:${s[2] || 'desc'}` : '';
}
async function loadLeagueStats(lv, refresh){
  const { league } = lv, fam = SPORT[league], maxAge = refresh ? 0 : LEAGUE_STATS_MS;
  const groups = leagueOf(league).espnGroups, web = `${WEB_API}/${fam}/${league}/statistics`, cfb = groups ? `&groups=${groups}` : '';
  let snap, table;
  if (sortFam(league) === 'soccer') {
    if (lv.who === 'teams') {
      snap = await getStandings(league, undefined, refresh ? 0 : STANDINGS_MS);
      table = soccerTeamTable(snap.value);
    } else {
      snap = await snapshotJSON(leagueCaches.soccer, `${API}/soccer/${league}/statistics`, maxAge);
      table = soccerLeaders(snap.value);
    }
  } else if (sortFam(league) === 'college' && lv.who === 'players') {
    const [leaders, teams] = await Promise.all([snapshotJSON(leagueCaches.players, `${API}/football/college-football/statistics`, maxAge),
      snapshotJSON(leagueCaches.teams, `${web}/byteam?limit=500${cfb}`, maxAge).catch(() => null)]);
    const fbs = teams?.value?.teams?.length ? new Set(teams.value.teams.map(t => String(t.team?.id))) : null;
    snap = { stale:leaders.stale || !teams || teams.stale };
    table = collegeLeaders(leaders.value, fbs);
  } else if (lv.who === 'teams') {
    snap = await snapshotJSON(leagueCaches.teams, `${web}/byteam?limit=500${cfb}`, maxAge);
    table = leagueStatTable(snap.value, 'teams');
  } else {
    const url = `${web}/byathlete?limit=${STATS_PAGE}&sort=${encodeURIComponent(playerSortFor(lv))}${cfb}`;
    snap = await readSnapshot(leagueCaches.players, url, () => cachedResponse(leagueCaches.players, url, maxAge, () => allPages(url)));
    table = leagueStatTable(snap.value, 'players');
  }
  if (!table.rows.length) throw new Error('stats unavailable');
  lv.stats = { ...lv.stats, [lv.who]:table };
  lv.statsDelayed = !!snap.stale;
}
// The columns shown for the current category. Advanced ones calculate from each row's numbers.
function leagueColumns(lv){
  const tbl = lv.stats?.[lv.who], cat = leagueCat(lv);
  if (!tbl || !cat) return [];
  const gp = ['general.gamesPlayed', 'general.games', 'batting.gamesPlayed', 'pitching.gamesPlayed', 'scoring.appearances', 'table.gamesPlayed'];
  const gpCol = tbl.defs.flatMap(d => d.cols).find(c => gp.includes(c.key));
  if (cat.adv) {
    const rows = leagueRows(lv);
    return [gpCol, ...cat.adv.cols.map(([k, label, tip, calc, fmt, low]) => ({ key:`adv.${k}`, label, tip, low:!!low,
      calc:r => { const x = calc(key => r.vals[key]?.v ?? null, rows); return x == null || !Number.isFinite(x) ? null : x; }, fmt:FORMAT[fmt] }))].filter(Boolean);
  }
  const own = tbl.defs.find(d => d.name === cat.name)?.cols || [];
  return [...(gpCol && !own.some(c => c.key === gpCol.key) ? [gpCol] : []), ...own].map(c => ({ ...c, low:LOWER_BETTER.test(c.key.split('.').pop()) }));
}
// The rows for the current category: for players, only those with a number in it (ESPN's lists can include every
// player, such as skaters with no shots against in the goalies' list).
function leagueRows(lv){
  const tbl = lv.stats?.[lv.who], cat = leagueCat(lv);
  if (!tbl || !cat || lv.who !== 'players') return tbl?.rows || [];
  const base = cat.adv?.base || cat.name, keys = (tbl.defs.find(d => d.name === base)?.cols || []).map(c => c.key)
    .filter(k => !/games|appearances/i.test(k));
  const min = cat.adv?.min; // rates need a minimum sample: a running back's one pass isn't a passer rating
  return tbl.rows.filter(r => keys.some(k => r.vals[k]?.v) && (!min || (r.vals[min[0]]?.v ?? 0) >= min[1]));
}
function cellOf(r, c){
  if (c.calc) { const v = c.calc(r); return { v, d:v == null ? '–' : c.fmt(v) }; }
  const x = r.vals[c.key];
  return { v:x?.v ?? null, d:x?.d ?? '' };
}
function renderLeagueStats(lv){
  const tbl = lv.stats?.[lv.who];
  if (!tbl) return `<div class="empty">No stats available.</div>`;
  const cats = leagueCats(lv), cat = leagueCat(lv), cols = leagueColumns(lv);
  if (!lv.sort || (lv.sort.key !== '_name' && !cols.some(c => c.key === lv.sort.key))) {
    // default: the category's sort stat for players, a per-game stat for teams, else the first stat after games played
    const want = lv.who === 'players' && !cat.adv ? playerSortFor({ ...lv, cat:cat.name }).split(':') : [];
    const c = cols.find(x => x.key === want[0]) || (lv.who === 'teams' && cols.find(x => cols.some(y => y.label === `${x.label} TOT`))) || cols.find(x => !/games|appearances/i.test(x.key)) || cols[0];
    lv.sort = { key:c?.key, dir:want[1] || (c?.low ? 'asc' : 'desc') };
  }
  const { key, dir } = lv.sort, sortCol = cols.find(c => c.key === key);
  const rows = leagueRows(lv).map(r => ({ r, cells:cols.map(c => cellOf(r, c)) }));
  const ki = cols.indexOf(sortCol);
  rows.sort((a, b) => {
    if (key === '_name') return dir === 'asc' ? a.r.name.localeCompare(b.r.name) : b.r.name.localeCompare(a.r.name);
    const va = a.cells[ki]?.v, vb = b.cells[ki]?.v;
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return dir === 'asc' ? va - vb : vb - va;
  });
  const shown = lv.all ? rows : rows.slice(0, LEAGUE_TABLE_ROWS);
  const arrow = k => k === key ? (dir === 'asc' ? ' ▲' : ' ▼') : '';
  const aria = k => k === key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none';
  const nameHead = lv.who === 'teams' ? 'Team' : 'Player';
  const head = `<tr><th aria-sort="${aria('_name')}"><button class="sortbtn" data-lsort="_name">${nameHead}${arrow('_name')}</button></th>${cols.map(c =>
    `<th aria-sort="${aria(c.key)}" title="${esc(c.tip)}"><button class="sortbtn${c.key === key ? ' on' : ''}" data-lsort="${esc(c.key)}">${esc(c.label)}${arrow(c.key)}</button></th>`).join('')}</tr>`;
  const nameCell = r => lv.who === 'teams'
    ? `<a class="tlink" href="#/t/${esc(lv.league)}/${esc(r.id)}">${img(logoOf(r.team), 'logo', r.team?.abbreviation)}<span>${esc(r.short)}</span></a>`
    : `${playerLink(lv.league, r.id, esc(r.short))}<span class="pos">${esc([r.teamAbbr, r.pos].filter(Boolean).join(' · '))}</span>`;
  const body = shown.map(({ r, cells }, i) => `<tr><td class="pl"><span class="rkn">${i + 1}</span>${nameCell(r)}</td>${cells.map((c, j) => `<td class="${cols[j].key === key ? 'sorted' : ''}">${esc(c.d)}</td>`).join('')}</tr>`).join('');
  const std = cats.filter(c => !c.adv), adv = cats.filter(c => c.adv);
  const chip = c => `<button class="chip${c.adv ? ' adv' : ''}" data-lcat="${esc(c.name)}" aria-pressed="${c.name === cat.name}">${esc(c.adv ? c.label.replace(/^Advanced (\w)/, (_, x) => x.toUpperCase()) : c.label)}</button>`;
  const advTips = cat.adv ? `<div class="note">${cols.filter(c => c.calc).map(c => `<b>${esc(c.label)}</b>: ${esc(c.tip)}`).join(' · ')}. Calculated from ESPN's season numbers${cat.adv.min ? `; players with at least ${cat.adv.min[1]} ${esc(cat.adv.min[2])}` : ''}.</div>` : '';
  const source = sortFam(lv.league) === 'soccer' && lv.who === 'players' ? "ESPN's goal and assist leaders." :
    sortFam(lv.league) === 'college' && lv.who === 'players' ? "FBS players in ESPN's leader lists (top 50 in 13 stats)." :
    lv.who === 'players' ? "Players who qualify in ESPN's list for this category." : '';
  return `<div class="pchips">${std.map(chip).join('')}</div>
    ${adv.length ? `<div class="pchips"><span class="small advlabel">Advanced</span>${adv.map(chip).join('')}</div>` : ''}
    <div class="small statseason">${esc([[tbl.season, tbl.seasonType].filter(Boolean).join(' '), source, 'Tap a column to sort.'].filter(Boolean).join(' · '))}</div>
    <div class="tablewrap"><table class="ptable lstats"><thead>${head}</thead><tbody>${body}</tbody></table></div>
    ${rows.length > shown.length ? `<button class="more" data-lall>Show all ${rows.length}</button>` : ''}
    ${advTips}`;
}
