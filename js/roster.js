/* ---------- Roster tab ----------
   Every player with a photo, the stats that matter most for the sport, and a bio line: age, birthplace,
   college, draft position and current contract.
   Data, all through cachedResponse:
   - the team roster (site API): photo, age, birthplace, college, and for the NBA and NFL the current contract
   - the team's player season stats (site API): the stat line on each card
   - each player's athlete record (core API): draft year, round and pick, and the drafting team; loaded a few at a
     time after the page is drawn, then the page redraws
   Requests are shared and reused through cachedResponse, run a few at a time through runPool, and the roster and
   stats fall back to the last good answer through readSnapshot. Per-sport differences live in ROSTER_SPORTS. A league without an entry has no Roster tab. */

const ROSTER_MS = 6 * H;               // rosters, bios and contracts change slowly
const ROSTER_STATS_MS = 30 * 60e3;     // season stats: refreshed on a later visit
const ROSTER_DETAIL_CONCURRENCY = 6;   // athlete records requested at once (runPool)
const CORE = 'https://sports.core.api.espn.com/v2/sports';

// stats: [stat, label]; the first is how a group is ordered (most first). A stat can name ESPN's stat group
//   ("passing.interceptions" vs "defensiveInterceptions.interceptions") when the same name means different things.
// groups: how players are grouped on the page, by ESPN position abbreviation; a group's own stats replace the sport's.
// contracts: ESPN lists current contracts for this league (NBA and NFL only).
// undraftedWhenMissing: ESPN's draft records are complete enough that a missing one means undrafted (spot-checked for
//   the NBA and NFL; NHL and MLB records miss real picks, so a missing draft shows nothing there).
const ROSTER_SPORTS = {
  nba: {
    stats: [['avgMinutes', 'MIN', 1], ['avgPoints', 'PTS', 1], ['avgRebounds', 'REB', 1], ['avgAssists', 'AST', 1],
            ['fieldGoalPct', 'FG%', 1], ['threePointFieldGoalPct', '3P%', 1]],
    groups: [{ label:'Guards', pos:/^(PG|SG|G)$/ }, { label:'Forwards', pos:/^(SF|PF|F|G-F|F-G)$/ }, { label:'Centers', pos:/^(C|F-C|C-F)$/ }],
    contracts: true, undraftedWhenMissing: true,
  },
  nfl: {
    stats: [['general.gamesPlayed', 'GP']],
    groups: [
      { label:'Quarterbacks', pos:/^QB$/, stats:[['passing.passingYards', 'YDS'], ['passing.passingTouchdowns', 'TD'], ['passing.interceptions', 'INT'], ['passing.completionPct', 'CMP%'], ['passing.QBRating', 'RTG'], ['rushing.rushingYards', 'RUSH']] },
      { label:'Running backs', pos:/^(RB|FB)$/, stats:[['rushing.rushingYards', 'YDS'], ['rushing.rushingAttempts', 'CAR'], ['rushing.yardsPerRushAttempt', 'AVG'], ['rushing.rushingTouchdowns', 'TD'], ['receiving.receptions', 'REC'], ['receiving.receivingYards', 'REC YDS']] },
      { label:'Wide receivers', pos:/^WR$/, stats:[['receiving.receivingYards', 'YDS'], ['receiving.receptions', 'REC'], ['receiving.receivingTargets', 'TGT'], ['receiving.receivingTouchdowns', 'TD'], ['receiving.yardsPerReception', 'AVG']] },
      { label:'Tight ends', pos:/^TE$/, stats:[['receiving.receivingYards', 'YDS'], ['receiving.receptions', 'REC'], ['receiving.receivingTargets', 'TGT'], ['receiving.receivingTouchdowns', 'TD'], ['receiving.yardsPerReception', 'AVG']] },
      { label:'Offensive line', pos:/^(OT|T|G|OG|C|OL)$/ },
      { label:'Defensive line', pos:/^(DE|DT|NT|DL|EDGE)$/, stats:[['defensive.totalTackles', 'TKL'], ['defensive.sacks', 'SACK'], ['defensive.tacklesForLoss', 'TFL'], ['defensive.passesDefended', 'PD'], ['general.fumblesForced', 'FF']] },
      { label:'Linebackers', pos:/^(LB|ILB|OLB|MLB)$/, stats:[['defensive.totalTackles', 'TKL'], ['defensive.sacks', 'SACK'], ['defensive.tacklesForLoss', 'TFL'], ['defensive.passesDefended', 'PD'], ['general.fumblesForced', 'FF']] },
      { label:'Defensive backs', pos:/^(CB|S|FS|SS|DB)$/, stats:[['defensive.totalTackles', 'TKL'], ['defensiveInterceptions.interceptions', 'INT'], ['defensive.passesDefended', 'PD'], ['defensive.tacklesForLoss', 'TFL']] },
      { label:'Specialists', pos:/^(PK|K|P|LS)$/, statsByPos:{
        PK:[['kicking.fieldGoalsMade', 'FGM'], ['kicking.fieldGoalAttempts', 'FGA'], ['kicking.fieldGoalPct', 'FG%'], ['kicking.longFieldGoalMade', 'LNG'], ['kicking.extraPointsMade', 'XPM']],
        K:[['kicking.fieldGoalsMade', 'FGM'], ['kicking.fieldGoalAttempts', 'FGA'], ['kicking.fieldGoalPct', 'FG%'], ['kicking.longFieldGoalMade', 'LNG'], ['kicking.extraPointsMade', 'XPM']],
        P:[['punting.punts', 'PUNTS'], ['punting.grossAvgPuntYards', 'AVG'], ['punting.netAvgPuntYards', 'NET'], ['punting.puntsInside20', 'IN20']] } },
    ],
    contracts: true, undraftedWhenMissing: true,
  },
};
ROSTER_SPORTS.nhl = {
  stats: [['offensive.points', 'PTS'], ['offensive.goals', 'G'], ['offensive.assists', 'A'], ['general.plusMinus', '+/-'],
          ['general.timeOnIcePerGame', 'TOI'], ['offensive.shotsTotal', 'S'], ['offensive.powerPlayGoals', 'PPG']],
  groups: [
    { label:'Centers', pos:/^C$/, stats:[['offensive.points', 'PTS'], ['offensive.goals', 'G'], ['offensive.assists', 'A'], ['general.plusMinus', '+/-'],
      ['general.timeOnIcePerGame', 'TOI'], ['offensive.faceoffPercent', 'FO%']] },
    { label:'Wingers', pos:/^(LW|RW|W|F)$/ },
    { label:'Defense', pos:/^D$/, stats:[['offensive.points', 'PTS'], ['offensive.goals', 'G'], ['offensive.assists', 'A'], ['general.plusMinus', '+/-'],
      ['general.timeOnIcePerGame', 'TOI'], ['penalties.penaltyMinutes', 'PIM']] },
    { label:'Goalies', pos:/^G$/, stats:[['general.games', 'GP'], ['general.wins', 'W'], ['general.losses', 'L'], ['defensive.overtimeLosses', 'OTL'],
      ['defensive.avgGoalsAgainst', 'GAA'], ['defensive.savePct', 'SV%']] },
  ],
  contracts: false,
};
ROSTER_SPORTS.mlb = {
  stats: [['batting.plateAppearances', 'PA'], ['batting.avg', 'AVG'], ['batting.homeRuns', 'HR'], ['batting.RBIs', 'RBI'],
          ['batting.OPS', 'OPS'], ['batting.stolenBases', 'SB'], ['batting.WARBR', 'WAR']],
  groups: [
    { label:'Starting pitchers', pos:/^SP$/, stats:[['pitching.innings', 'IP'], ['pitching.wins', 'W'], ['pitching.losses', 'L'], ['pitching.ERA', 'ERA'],
      ['pitching.WHIP', 'WHIP'], ['pitching.strikeouts', 'K'], ['pitching.WARBR', 'WAR']] },
    { label:'Relief pitchers', pos:/^(RP|P|CL)$/, stats:[['pitching.gamesPlayed', 'G'], ['pitching.saves', 'SV'], ['pitching.holds', 'HLD'], ['pitching.ERA', 'ERA'],
      ['pitching.WHIP', 'WHIP'], ['pitching.strikeouts', 'K'], ['pitching.innings', 'IP']] },
    { label:'Catchers', pos:/^C$/ },
    { label:'Infielders', pos:/^(1B|2B|3B|SS|IF|UT)$/ },
    { label:'Outfielders', pos:/^(LF|CF|RF|OF)$/ },
    { label:'Designated hitters', pos:/^(DH|TWP)$/ },
  ],
  contracts: false,
};
// WNBA: the NBA's layout. ESPN lists no WNBA contracts, and its WNBA draft records aren't verified, so no "Undrafted".
ROSTER_SPORTS.wnba = { ...ROSTER_SPORTS.nba, contracts:false, undraftedWhenMissing:false };
// College football: the NFL's position groups and stat lines. Players are amateurs: class year instead of age, no
// college line (it's the team), and no draft or contract.
// ESPN's college rosters stop at 100 players (Stanford's starting quarterback was missing), so players with season stats
// who aren't on the roster are added from the stats data.
ROSTER_SPORTS['college-football'] = { stats:ROSTER_SPORTS.nfl.stats, groups:ROSTER_SPORTS.nfl.groups, contracts:false, amateur:true, addFromStats:true };
// Soccer (MLS, NWSL): ESPN's site API has no team player stats, so each player's season stats come from the core API
// (statsFrom:'core'), a few at a time after the first draw. No draft or contract data; nationality stands in for birthplace.
const SOCCER_ROSTER = {
  stats: [['general.appearances', 'APP'], ['general.starts', 'GS'], ['general.minutes', 'MIN'], ['offensive.totalGoals', 'G'],
          ['offensive.goalAssists', 'A'], ['offensive.shotsOnTarget', 'SOT']],
  groups: [
    { label:'Goalkeepers', pos:/^G$/, stats:[['general.appearances', 'APP'], ['general.minutes', 'MIN'], ['goalKeeping.saves', 'SV'],
      ['goalKeeping.goalsConceded', 'GA'], ['goalKeeping.cleanSheet', 'CS']] },
    { label:'Defenders', pos:/^D$/ }, { label:'Midfielders', pos:/^M$/ }, { label:'Forwards', pos:/^F$/ },
  ],
  contracts:false, draft:false, statsFrom:'core',
};
ROSTER_SPORTS['usa.1'] = SOCCER_ROSTER;
ROSTER_SPORTS['usa.nwsl'] = SOCCER_ROSTER;
// ESPN's roster groups that are a status, not a position: these players get their own sections at the end.
const ROSTER_STATUS = { injuredReserveOrOut:'Injured reserve / out', suspended:'Suspended', practiceSquad:'Practice squad' };
const hasRoster = league => !!ROSTER_SPORTS[league];

const rosterCache = new Map(), rosterStatsCache = new Map(), athleteCache = new Map(), coreTeamCache = new Map();
const rosterUrl = (league, id) => `${API}/${SPORT[league]}/${league}/teams/${id}/roster`;
// Regular season always (after a season ESPN's default is the playoffs), optionally a given season.
const rosterStatsUrl = (league, id, season) => `${API}/${SPORT[league]}/${league}/teams/${id}/athletes/statistics?seasontype=2${season ? `&season=${season}` : ''}`;
const noStats = d => !(d?.results || []).some(c => (c.leaders || []).length);
const coreAthleteUrl = (league, id) => `${CORE}/${SPORT[league]}/leagues/${league}/athletes/${id}`;
const httpsRef = ref => typeof ref === 'string' ? ref.replace(/^http:/, 'https:') : '';

// ESPN lists players either flat or in position groups ({ position, items }).
const rosterAthletes = data => (data?.athletes || []).flatMap(a => Array.isArray(a?.items)
  ? a.items.map(x => ({ ...x, rosterGroup:a.position })) : [a]).filter(a => a?.id);

// The roster's athletes in the app's player shape. Pure: data in, players out.
function normalizeRoster(league, data){
  return rosterAthletes(data).map(a => {
    const bp = a.birthPlace || {};
    const c = a.contract;
    return {
      id:String(a.id),
      name:a.displayName || a.fullName || '',
      jersey:a.jersey || '',
      pos:a.position?.abbreviation || '',
      posName:a.position?.displayName || '',
      photo:safeUrl(a.headshot?.href || ''),
      age:Number.isFinite(a.age) ? a.age : null,
      birthplace:[bp.city, bp.state || (bp.country && bp.country !== 'USA' ? bp.country : '')].filter(Boolean).join(', '),
      college:a.college?.shortName || a.college?.name || '',
      height:a.displayHeight || '', weight:a.displayWeight || '',
      experience:Number.isFinite(a.experience?.years) ? a.experience.years : null,
      classYear:a.experience?.displayValue || '',
      nationality:typeof a.citizenship === 'string' ? a.citizenship : '',
      injury:(a.injuries || [])[0]?.status || '',
      listStatus:ROSTER_STATUS[a.rosterGroup] || '',
      contract:ROSTER_SPORTS[league]?.contracts && c?.salary > 0 && c.active !== false
        ? { salary:c.salary, years:Number.isFinite(c.yearsRemaining) ? c.yearsRemaining : null, season:c.season?.year || null } : null,
    };
  });
}

// Players in the stats reply who aren't on the roster, in the roster's player shape (name, position, photo only).
function statOnlyPlayers(data, known){
  const out = new Map();
  for (const cat of data?.results || []) for (const l of cat.leaders || []) {
    const a = l.athlete, id = String(a?.id || '');
    if (!id || known.has(id) || out.has(id)) continue;
    out.set(id, { id, statOnly:true, name:a.displayName || a.fullName || '', jersey:a.jersey || '', pos:a.position?.abbreviation || '', posName:a.position?.displayName || '',
      photo:safeUrl(a.headshot?.href || ''), age:null, birthplace:'', college:'', height:'', weight:'', experience:null, classYear:'', injury:'', listStatus:'', contract:null });
  }
  return [...out.values()];
}
// Player id → { stat name: { value, display } } from the team's athletes/statistics reply.
function rosterStatIndex(data){
  const out = {};
  for (const cat of data?.results || []) for (const l of cat.leaders || []) {
    const id = String(l.athlete?.id || '');
    if (!id) continue;
    const s = out[id] ||= {};
    for (const g of l.statistics || []) for (const x of g.stats || []) {
      const v = { value:x.value, display:x.displayValue };
      if (!(x.name in s)) s[x.name] = v;
      if (g.name) s[`${g.name}.${x.name}`] = v;
    }
  }
  return out;
}

// "$28.0M", "$950K"
function fmtMoney(n){
  if (!(n > 0)) return '';
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, '')}M`;
  return `$${Math.round(n / 1e3)}K`;
}
// "$28M this season · 3 years left"
function fmtContract(c){
  if (!c) return '';
  const yrs = c.years == null ? '' : c.years <= 1 ? 'final year' : `${c.years} years left`;
  return [`${fmtMoney(c.salary)} this season`, yrs].filter(Boolean).join(' · ');
}
// "Drafted 2017 · Rd 1, Pick 22 by BKN"; "Undrafted"
function fmtDraft(d){
  if (!d) return '';
  if (d.undrafted) return 'Undrafted';
  return `Drafted ${d.year} · Rd ${d.round}, Pick ${d.pick}${d.team ? ` by ${d.team}` : ''}`;
}

// Roster and stats follow the app's data policy: shared requests through cachedResponse, and readSnapshot falls back to the
// last good answer (up to a day old) when ESPN fails, with "ESPN updates delayed" in the header.
async function loadRoster(team, active){
  const { league, id } = team, cfg = ROSTER_SPORTS[league];
  const seasonStats = season => {
    const url = rosterStatsUrl(league, id, season);
    return readSnapshot(rosterStatsCache, url, () => cachedResponse(rosterStatsCache, url, ROSTER_STATS_MS, () => getJSON(url))).catch(() => null);
  };
  const rUrl = rosterUrl(league, id);
  let [data, stats] = await Promise.all([
    readSnapshot(rosterCache, rUrl, () => cachedResponse(rosterCache, rUrl, ROSTER_MS, () => getJSON(rUrl))),
    cfg?.statsFrom === 'core' ? null : seasonStats(),
  ]);
  // Offseason: this season has no games yet, so show last season's stats and say so.
  const year = stats?.value?.requestedSeason?.year || stats?.value?.season?.year;
  let statsNote = year ? `Stats are from the ${seasonLabel(league, year)} regular season.` : '';
  if (noStats(stats?.value) && year) {
    const prev = await seasonStats(year - 1);
    if (!noStats(prev?.value)) { stats = prev; statsNote = `Stats are from the ${seasonLabel(league, year - 1)} regular season; the ${seasonLabel(league, year)} season hasn't started.`; }
  }
  if (!active()) return;
  const players = normalizeRoster(league, data.value);
  if (cfg?.addFromStats) players.push(...statOnlyPlayers(stats?.value, new Set(players.map(p => p.id))));
  if (!players.length) throw new Error('roster unavailable');
  team.roster = { players, stats:rosterStatIndex(stats?.value), statsNote, drafts:{} };
  team.rosterDelayed = !!(data.stale || (cfg?.statsFrom !== 'core' && (!stats || stats.stale)));
  if (cfg?.amateur || cfg?.draft === false) players.forEach(p => { team.roster.drafts[p.id] = null; });
  if (cfg?.amateur) fillStatOnlyPlayers(team, active);
  else if (cfg?.draft !== false) loadRosterDrafts(team, active); // after the first draw; redraws as records arrive
  if (cfg?.statsFrom === 'core') loadCorePlayerStats(team, active);
}

// Background loads redraw the Roster tab once per burst, and only while this roster is still the one on screen.
function rosterRedrawer(r, active){
  let timer = null;
  return () => {
    if (timer || !active()) return;
    timer = setTimeout(() => { timer = null; if (active() && tview.tab === 'roster' && tview.roster === r) renderTeam(); }, 150);
  };
}

// Soccer: each player's season stats from the core API (regular season of the team's current season), into the same
// { "group.name": { value, display } } index the site stats use, a few players at a time. Redraws as they arrive.
const coreStatsCache = new Map(), soccerSeasonCache = new Map();
async function loadCorePlayerStats(team, active){
  const r = team.roster, league = team.league, changed = rosterRedrawer(r, active);
  const seasonUrl = `${API}/soccer/${league}/teams/${team.id}/statistics`;
  const season = await readSnapshot(soccerSeasonCache, seasonUrl,
    () => cachedResponse(soccerSeasonCache, seasonUrl, ROSTER_MS, () => getJSON(seasonUrl))).catch(() => null);
  const year = season?.value?.season?.year;
  if (!active()) return;
  if (!year) { r.players.forEach(p => { r.stats[p.id] ||= {}; }); changed(); return; } // no season: cards without stats
  r.statsNote = `Stats are from the ${year} regular season.`;
  await runPool(r.players.filter(p => !r.stats[p.id]), ROSTER_DETAIL_CONCURRENCY, async p => {
    if (!active()) return;
    const url = `${CORE}/soccer/leagues/${league}/seasons/${year}/types/1/athletes/${p.id}/statistics`;
    const d = await readSnapshot(coreStatsCache, url, () => cachedResponse(coreStatsCache, url, ROSTER_STATS_MS, () => getJSON(url))).catch(() => null);
    const s = {};
    for (const c of d?.value?.splits?.categories || []) for (const x of c.stats || []) {
      const v = { value:x.value, display:x.displayValue };
      if (!(x.name in s)) s[x.name] = v;
      s[`${c.name}.${x.name}`] = v;
    }
    r.stats[p.id] = s; // empty when the player has no stats this season (a new signing): the card shows none
    changed();
  });
}
// Hometown, class year and number for players added from the stats data (a handful), from their athlete records.
async function fillStatOnlyPlayers(team, active){
  const r = team.roster, league = team.league, changed = rosterRedrawer(r, active);
  await runPool(r.players.filter(p => p.statOnly), ROSTER_DETAIL_CONCURRENCY, async p => {
    const url = coreAthleteUrl(league, p.id);
    const a = await cachedResponse(athleteCache, url, ROSTER_MS, () => getJSON(url)).catch(() => null);
    if (!a) return; // the card keeps what the stats data gave
    const bp = a.birthPlace || {};
    Object.assign(p, { jersey:p.jersey || a.jersey || '', classYear:a.experience?.displayValue || '',
      birthplace:[bp.city, bp.state || (bp.country && bp.country !== 'USA' ? bp.country : '')].filter(Boolean).join(', ') });
    changed();
  });
}

// The draft line for one player, from the athlete record and the drafting team's core record (both cached and shared).
async function rosterDraft(league, pid){
  const url = coreAthleteUrl(league, pid);
  const a = await cachedResponse(athleteCache, url, ROSTER_MS, () => getJSON(url));
  const d = a?.draft;
  if (!(d?.year && d.round && d.selection)) return ROSTER_SPORTS[league]?.undraftedWhenMissing ? { undrafted:true } : null;
  const ref = httpsRef(d.team?.$ref);
  const t = ref ? await cachedResponse(coreTeamCache, ref, 24*H, () => getJSON(ref)).catch(() => null) : null;
  return { year:d.year, round:d.round, pick:d.selection, team:t?.abbreviation || '' };
}

// Draft details, a few players at a time, with one redraw per burst. Drafts start empty on every load: records already
// fetched come straight from the cache, and one that failed is asked for again on the next visit.
async function loadRosterDrafts(team, active){
  const r = team.roster, league = team.league, changed = rosterRedrawer(r, active);
  await runPool(r.players, ROSTER_DETAIL_CONCURRENCY, async p => {
    if (!active()) return;
    r.drafts[p.id] = await rosterDraft(league, p.id).catch(() => null); // a failure shows no draft line
    changed();
  });
}

function rosterCard(p, statDefs, stats, draft, loadingDraft, amateur, loadingStats){
  const s = stats || {};
  const line = statDefs.filter(([k]) => s[k]?.display != null).map(([k, label]) => `<span><b>${esc(s[k].display)}</b> ${esc(label)}</span>`).join('');
  const facts = [
    p.age != null ? `Age ${p.age}` : amateur && p.classYear ? p.classYear : '',
    p.birthplace ? `From ${p.birthplace}` : p.nationality ? p.nationality : '',
    !amateur && p.college ? p.college : '',
  ].filter(Boolean);
  const drafted = loadingDraft ? '' : fmtDraft(draft);
  const contract = fmtContract(p.contract);
  return `<div class="rcard">
    ${p.photo ? `<img class="rphoto" src="${esc(p.photo)}" alt="" loading="lazy" onerror="this.removeAttribute('src')">` : `<span class="rphoto ph">${esc((p.name.match(/\b\w/g) || []).slice(0, 2).join(''))}</span>`}
    <div class="rbody">
      <div class="rname">${esc(p.name)}<span class="rmeta">${esc([p.jersey ? '#' + p.jersey : '', p.pos].filter(Boolean).join(' · '))}</span>${p.injury && !p.listStatus ? `<span class="tagx out">${esc(p.injury)}</span>` : ''}</div>
      ${line ? `<div class="rstats">${line}</div>` : loadingStats ? '<div class="rstats rload">Stats…</div>' : ''}
      ${facts.length ? `<div class="rfacts">${esc(facts.join(' · '))}</div>` : ''}
      ${drafted || loadingDraft ? `<div class="rdraft${loadingDraft ? ' rload' : ''}">${loadingDraft ? 'Draft…' : esc(drafted)}</div>` : ''}
      ${contract ? `<div class="rcontract">${esc(contract)}</div>` : ''}
    </div></div>`;
}

// The stat line for a player in a group: by position, else the group's, else the sport's.
const rosterStatDefs = (cfg, g, p) => g?.statsByPos?.[p.pos] || g?.stats || cfg.stats;
function renderRoster(team){
  const r = team.roster, cfg = ROSTER_SPORTS[team.league];
  if (!r || !cfg) return `<div class="empty">No roster available.</div>`;
  const defsOf = (g, p) => rosterStatDefs(cfg, g, p);
  const val = (g, p) => r.stats[p.id]?.[defsOf(g, p)[0][0]]?.value ?? -1;
  const order = g => (a, b) => val(g, b) - val(g, a) || a.name.localeCompare(b.name);
  const active = r.players.filter(p => !p.listStatus);
  const groupOf = p => cfg.groups.find(g => g.pos.test(p.pos));
  const sections = cfg.groups.map(g => ({ label:g.label, g, list:active.filter(p => groupOf(p) === g).sort(order(g)) }));
  const rest = active.filter(p => !groupOf(p));
  if (rest.length) sections.push({ label:'Other', g:null, list:rest.sort(order(null)) });
  for (const label of Object.values(ROSTER_STATUS)) {
    const list = r.players.filter(p => p.listStatus === label).sort((a, b) => a.name.localeCompare(b.name));
    if (list.length) sections.push({ label, list, status:true });
  }
  const card = (p, g) => rosterCard(p, defsOf(g, p), r.stats[p.id], r.drafts[p.id], !(p.id in r.drafts), cfg.amateur, cfg.statsFrom === 'core' && !(p.id in r.stats));
  const withContracts = cfg.contracts && r.players.some(p => p.contract);
  return sections.filter(x => x.list.length).map(x => `<section><h2 class="sec">${esc(x.label)} <span class="count">${x.list.length}</span></h2>
      <div class="rgrid">${x.list.map(p => card(p, x.status ? groupOf(p) : x.g)).join('')}</div></section>`).join('')
    + `<div class="note">${esc(r.statsNote || 'Stats are this season\'s.')} Each group is ordered by its first stat.${withContracts ? ' Contracts show this season\'s salary and the years left, as ESPN lists them.'
      : !cfg.contracts && !cfg.amateur ? ' ESPN doesn\'t list contracts for this league.' : ''}</div>`;
}
