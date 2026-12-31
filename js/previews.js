/* ---------- Preview (upcoming) ---------- */
const previewInjuries = injuries => (injuries || []).map(t => ({ ...t,
  injuries:(t.injuries || []).filter(i => !injuryActive(injuryStatus(i))),
})).filter(t => t.injuries.length);

function renderPreview(g){
  const own = sportOrDefaults(g.league).preview(g);
  if (own != null) return own;
  const s = g.s, out = [previewInfo(g), previewMatchup(g)];
  const ld = leaders(g); if (ld) out.push(ld.replace('Top performers', 'Season leaders'));
  const inj = previewInjuries(s.injuries);
  if (inj.length) out.push(`<div class="box"><h3>Injury report</h3><div class="two">${inj.map(t => `<div><div class="teamhead" style="font-size:14px">${img(logoOf(t.team), 'logo')}${esc(t.team?.displayName)}</div>
    <ul class="plays">${t.injuries.slice(0, 12).map(i => `<li style="grid-template-columns:1fr auto"><span>${playerLink(g.league, i.athlete?.id, esc(i.athlete?.displayName))} <span class="small">${esc(i.athlete?.position?.abbreviation || '')}</span></span><span class="small">${esc(injuryStatus(i))}</span></li>`).join('')}</ul></div>`).join('')}</div></div>`);
  const ser = s.seasonseries?.find(series => series.type === 'head-to-head' || series.type === 'season');
  if (ser?.summary) out.push(`<div class="box"><h3>${ser.type === 'head-to-head' ? 'Head-to-head' : 'Regular season series'}</h3><div>${esc(ser.summary)}</div></div>`);
  return out.join('');
}

const PREVIEW_LOWER_IS_BETTER = new Set(['avgGoalsAgainst', 'avgPointsAgainst', 'totalPointsPerGameAllowed', 'yardsPerGameAllowed']);
const NHL_PREVIEW_TEAMS = 32;
const PREVIEW_RESULTS = { W:'Win', L:'Loss', OTL:'Overtime loss', T:'Tie', D:'Draw' };
/* ESPN's summary drops lastFiveGames once a game starts, so during and after it each team's own schedule supplies its
   recent games, in the same shape: { id, gameDate, gameResult, score, homeTeamId, awayTeamId, homeTeamScore,
   awayTeamScore, opponent, atVs }. */
const recentFormFallback = new Map(); // `${league}:${season}:${teamId}` → { events } once loaded, { loading:true } while loading
const recentFormKey = (g, teamId) => `${g.league}:${g.s?.header?.season?.year ?? ''}:${teamId}`;
function scheduleRecentEvents(events, teamId){
  const out = [];
  for (const e of events || []) {
    const c = e?.competitions?.[0], st = c?.status?.type || e?.status?.type;
    if (!c || !st?.completed) continue;
    const mine = (c.competitors || []).find(x => String(x.team?.id) === teamId), opp = (c.competitors || []).find(x => x !== mine);
    const us = num(scoreOf(mine?.score)), them = num(scoreOf(opp?.score));
    if (!mine || !opp || us == null || them == null) continue;
    const extra = String(st.shortDetail || st.detail || '').match(/\b(\d*OT|SO)\b/i)?.[1]?.toUpperCase();
    const result = mine.winner === true || us > them ? 'W' : opp.winner === true || us < them ? 'L' : 'T';
    const home = (c.competitors || []).find(x => x.homeAway === 'home'), away = (c.competitors || []).find(x => x.homeAway === 'away');
    out.push({ id:String(e.id), gameDate:e.date, gameResult:result, score:`${us}-${them}${extra ? ' ' + extra : ''}`,
      homeTeamId:String(home?.team?.id ?? ''), awayTeamId:String(away?.team?.id ?? ''), homeTeamScore:scoreOf(home?.score), awayTeamScore:scoreOf(away?.score),
      opponent:{ abbreviation:opp.team?.abbreviation, displayName:opp.team?.displayName }, atVs:mine.homeAway === 'home' ? 'vs' : '@' });
  }
  return out;
}
// Once a game has started, ESPN's summary can leave out a team's last five: they come from its schedule instead. Loaded
// when the Pregame tab shows, and again each hour at most (a finished game's result reaches the schedule).
const summaryLastFive = (g, teamId) => g.s.lastFiveGames?.find(row => String(row.team?.id) === teamId);
function loadRecentForm(game, g){
  if (g.state === 'pre' && !leagueOf(g.league).gameCenter) return; // (ESPN never has the PWHL's)
  for (const teamId of [g.away, g.home].map(c => c?.team?.id).filter(Boolean).map(String)) {
    if (summaryLastFive(g, teamId)?.events?.length) continue;
    const have = recentFormFallback.get(recentFormKey(g, teamId));
    if (!have || (!have.loading && Date.now() - have.at > H)) loadRecentFormFallback(game, g, teamId);
  }
}
function loadRecentFormFallback(game, g, teamId){
  const key = recentFormKey(g, teamId), season = g.s?.header?.season?.year;
  if (recentFormFallback.get(key)?.loading) return;
  recentFormFallback.set(key, { loading:true });
  const base = `${API}/${SPORT[g.league]}/${g.league}/teams/${encodeURIComponent(teamId)}`;
  // the game's own season: a past season's game is played out against that season's schedule
  Promise.allSettled(scheduleUrls(g.league, base, season ? `season=${encodeURIComponent(season)}` : '').map(url => teamSchedule(url, teamId)))
    .then(all => {
      const events = all.flatMap(r => r.status === 'fulfilled' ? r.value?.value?.events || [] : []);
      recentFormFallback.set(key, { events:scheduleRecentEvents(events, teamId), at:Date.now() });
      if (isCurrentGame(game) && game.tab === 'preview') renderGame(game);
    });
}
function previewRecentGames(g, teamId){
  let group = summaryLastFive(g, teamId);
  if (!group?.events?.length && (g.state !== 'pre' || leagueOf(g.league).gameCenter)) group = { events:recentFormFallback.get(recentFormKey(g, teamId))?.events || [] };
  const before = Date.parse(g.comp.date), seen = new Set();
  const games = [];
  for (const e of group?.events || []) {
    const date = Date.parse(e.gameDate), id = String(e.id ?? '');
    const scoreType = String(e.score ?? '').match(/\b(?:\d*OT|SO)\b/i)?.[0]?.toUpperCase();
    const result = leagueOf(g.league).otPoint && e.gameResult === 'L' && scoreType ? 'OTL' : e.gameResult;
    if (!(date < before) || id === String(g.id) || !Object.hasOwn(PREVIEW_RESULTS, result) || (id && seen.has(id))) continue;
    if (id) seen.add(id);
    const home = String(e.homeTeamId) === teamId;
    const [scored, allowed] = home ? [e.homeTeamScore, e.awayTeamScore] : [e.awayTeamScore, e.homeTeamScore];
    games.push({ id, date, result, scoreType, scored:num(scored), allowed:num(allowed),
      opponent:e.opponent?.abbreviation || e.opponent?.displayName, at:e.atVs });
  }
  return games.sort((a, b) => b.date - a.date).slice(0, 5);
}
function previewRest(previous, next){
  if (previous == null || !Number.isFinite(next)) return '';
  // Use Eastern schedule dates so travel or a DST change can't shift the rest count.
  const calendarDate = time => {
    const { year, month, day } = etParts(new Date(time));
    return Date.UTC(+year, +month - 1, +day);
  };
  const gap = (calendarDate(next) - calendarDate(previous)) / (24 * H);
  if (gap === 1) return 'Back-to-back';
  const days = Math.max(0, gap - 1);
  return `${days} ${days === 1 ? 'day' : 'days'} of rest`;
}
function previewForm(g, team, recent, stats){
  const counts = recent.reduce((out, r) => { out[r.result] = (out[r.result] || 0) + 1; return out; }, {});
  const record = Object.keys(PREVIEW_RESULTS).filter(result => counts[result]).map(result => `${counts[result]} ${result}`).join(' · ');
  const outcome = r => r.result === 'OTL' ? 'L' : r.result;
  const first = recent[0] && outcome(recent[0]), split = recent.findIndex(r => outcome(r) !== first);
  const streak = streakText(stats?.get('streak')?.displayValue) || (first
    ? streakText(first + (split < 0 ? recent.length : split)).replace(/5 straight/, '5+ straight') : '');
  const rest = previewRest(recent[0]?.date, Date.parse(g.comp.date));
  const context = [streak && `<span class="matchup-streak">${esc(streak)}</span>`,
    rest && `<span class="matchup-rest">${esc(rest)}</span>`].filter(Boolean).join(' ');
  const badges = recent.map(r => {
    const score = r.scored != null && r.allowed != null ? `${r.scored}–${r.allowed}${r.scoreType ? ' ' + r.scoreType : ''}` : '';
    const result = r.result === 'OTL' && r.scoreType === 'SO' ? 'Shootout loss' : PREVIEW_RESULTS[r.result];
    const label = [result, score, r.opponent && `${r.at === '@' ? 'at' : 'vs'} ${r.opponent}`, fmtDay(new Date(r.date))].filter(Boolean).join(' · ');
    const style = `matchup-result result-${r.result}`;
    return r.id ? `<a href="#/g/${esc(g.league)}/${esc(r.id)}" class="${style}" aria-label="${esc(label)}" title="${esc(label)}">${r.result}</a>`
      : `<span class="${style}" title="${esc(label)}">${r.result}</span>`;
  }).join('');
  return `<div><div class="teamhead">${img(logoOf(team), 'logo')}${esc(team.shortDisplayName || team.displayName)}</div>
    ${record ? `<div class="matchup-record"><span class="small">Last ${recent.length}</span><b>${record}</b></div>
      <div class="matchup-results" aria-label="Recent results, newest first">${badges}</div>` : '<div class="small">Recent results unavailable.</div>'}
    ${context ? `<div class="small matchup-context">${context}</div>` : ''}</div>`;
}
function nhlPreviewScoring(standings){
  const teams = {};
  for (const { id, st } of standingsLeaves(standings).flatMap(group => standRows(group.standings.entries))) {
    const gp = st.gamesPlayed?.value, goals = st.pointsFor?.value, shootoutWins = st.shootoutWins?.value;
    if (id === 'undefined' || ![gp, goals, shootoutWins].every(Number.isFinite) || gp <= 0 || goals < shootoutWins) continue;
    // ESPN standings award a goal for winning a shootout. The scoring average excludes it.
    teams[id] = { gpg:(goals - shootoutWins) / gp };
  }
  return Object.keys(teams).length === NHL_PREVIEW_TEAMS ? teams : null;
}
function previewMatchup(g){
  // your team first when Local bias is on, like the rest of the preview
  const teams = [g.away?.team, g.home?.team].sort((a, b) => isMine(g.league, b?.id) - isMine(g.league, a?.id));
  if (teams.some(t => t?.id == null)) return '';
  const recent = teams.map(t => previewRecentGames(g, String(t.id)));
  // A game in progress replaces these season comparisons with its own box score.
  const stats = teams.map(t => {
    if (g.state !== 'pre') return new Map();
    const box = g.s.boxscore?.teams?.find(row => String(row.team?.id) === String(t.id));
    return new Map((box?.statistics || []).map(stat => [stat.name, stat]));
  });
  const leagueStats = g.state === 'pre' ? sportOrDefaults(g.league).previewTeamStats(g) : [];
  const nhlRanks = leagueOf(g.league).leagueRanks === 'nhlApi', nhlRegular = nhlRanks && Number(g.s.header?.season?.type ?? 2) === 2;
  const rows = leagueStats.map(([key, label, unit]) => {
    const values = teams.map((t, i) => {
      const ranked = nhlRanks ? g.nx?.teamStats?.[t.id]?.[key] : null;
      const stat = stats[i].get(key);
      if (nhlRegular && key === 'avgGoals' && !ranked?.rank && !stat?.rankDisplayValue) {
        const scoring = g.nx?.matchupScoring, rk = nhlRank(scoring, t.id, 'gpg');
        if (rk) return { value:scoring[t.id].gpg.toFixed(2), rank:`${rk.tied ? 'Tied-' : ''}${ordinal(rk.rank)}` };
      }
      if (num(ranked?.v) == null) return { value:stat?.displayValue, rank:stat?.rankDisplayValue };
      const rank = ranked.rank || (num(ranked.v) === num(stat?.displayValue) ? stat?.rankDisplayValue : '');
      return { value:ranked.v, rank };
    });
    const numbers = values.map(({ value }) => num(value));
    if (numbers.every(n => n == null)) return '';
    const cells = values.map(({ value, rank }, i) => {
      const n = numbers[i], other = numbers[1 - i];
      if (n == null) return '<td>—</td>';
      const edge = other != null && (PREVIEW_LOWER_IS_BETTER.has(key) ? n < other : n > other);
      const place = Number(String(rank ?? '').match(/\d+/)?.[0]);
      const tier = nhlRegular && place >= 1 && place <= NHL_PREVIEW_TEAMS
        ? place <= 5 ? 'top' : place > NHL_PREVIEW_TEAMS - 5 ? 'bottom' : '' : '';
      const suffix = unit && !String(value).endsWith(unit) ? unit : '';
      const mark = edge ? '<span class="matchup-edge" title="Better in this matchup" aria-hidden="true">✓</span><span class="visually-hidden">Better in this matchup </span>' : '';
      return `<td>${mark}<b>${esc(value)}${suffix}</b>${rank ? `<div class="small matchup-rank ${tier}">${esc(leagueRankText(g.league, String(rank)))}</div>` : ''}</td>`;
    });
    return `<tr><th scope="row">${label}</th>${cells.join('')}</tr>`;
  }).join('');
  const form = recent.some(r => r.length) || stats.some(s => streakText(s.get('streak')?.displayValue));
  if (!form && !rows) return '';
  return `<div class="box preview-matchup"><h3>Team matchup</h3>
    ${form ? `<div class="matchup-form">${teams.map((t, i) => previewForm(g, t, recent[i], stats[i])).join('')}</div>` : ''}
    ${rows ? `<div class="tablewrap"><table aria-label="Season team comparison"><thead><tr><th scope="col">Season stats</th>
      ${teams.map(t => `<th scope="col">${esc(t.abbreviation || t.displayName)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>` : ''}</div>`;
}

/* ---------- NHL preview ---------- */
// Loaded after the game summary and filled in as it arrives:
//  - game rosters from ESPN's core API: who is scratched (teams announce this about an hour before puck drop)
//  - each team's player stats: numbers for injured and scratched players, and who to check for streaks
//  - league ranks for the season leaders (core API)
//  - recent game logs for each team's top scorers and goalies: hot and cold streaks
// Goalies: before the game, each team's available goalies (nhlPregameGoalies), season numbers and last start (ESPN doesn't
// name starters ahead of time: its roster's starter flag is never set for the NHL). Once the game is on, who started and
// who's in relief, from the box score.
const NHL_CORE = 'https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl';
// Both teams, my team first (otherwise away, then home)
const nhlSides = g => [g.away, g.home].filter(Boolean).map(c => ({ id:String(c.team?.id), abbr:c.team?.abbreviation, name:c.team?.displayName, team:c.team }))
  .sort((a, b) => isMine('nhl', b.id) - isMine('nhl', a.id));
// Loads the NHL side data into game.nx (the page's own game, not whichever game is showing when a request returns)
async function loadNhlExtra(game, g, state){
  const id = game.id, season = g.s.header?.season?.year, stype = g.s.header?.season?.type || 2;
  const x = game.nx ||= { players:{}, roster:{}, rosterChecks:{}, ranks:{}, logs:{}, career:{}, lines:{ seen:{}, samples:[] }, linesAt:0,
    started:false, done:false, playersStarted:false, playersDone:false, careerStarted:false, careerDone:false };
  g = { ...g, nx:x };
  const alive = () => isCurrentGame(game);
  const redraw = () => { if (alive() && ['preview', 'box', 'gamecast', 'summary'].includes(game.tab)) renderGame(game); };
  const sides = nhlSides(g);
  if (state === 'pre' && season && Number(stype) === 2 && !x.matchupScoring && !x.matchupScoringPending) {
    x.matchupScoringPending = true;
    getStandings('nhl', season).then(({ value }) => {
      x.matchupScoring = nhlPreviewScoring(value);
      if (x.matchupScoring) redraw();
    }).catch(() => {}).finally(() => { x.matchupScoringPending = false; });
  }
  if (!x.teamsStarted) {
    x.teamsStarted = true;
    x.teamStats ||= {};
    Promise.all(sides.map(async t => {
      try {
        const d = await getJSON(`${NHL_CORE}/seasons/${season}/types/${stype}/teams/${t.id}/statistics`);
        const r = {};
        for (const c of d.splits?.categories || []) for (const st of c.stats || []) if (!(st.name in r)) r[st.name] = { v:st.displayValue, rank:st.rankDisplayValue };
        x.teamStats[t.id] = r;
      } catch {}
    })).then(redraw);
  }
  // Recheck at puck drop even after a recent pregame fetch. Once live, retry teams whose scratches are still missing.
  const pre = state === 'pre', now = Date.now();
  const due = sides.filter(({ id:tid }) => {
    const check = x.rosterChecks[tid];
    if (!check || check.pre !== pre) return true;
    if (check.pending || now - check.at < 5*60e3) return false;
    return pre || !check.ok || (state === 'in' && !nhlScratches(g, tid).length);
  });
  if (due.length) {
    await Promise.all(due.map(async ({ id:tid }) => {
      const check = x.rosterChecks[tid] = { pre, at:now, pending:true };
      try {
        const data = await getJSON(`${NHL_CORE}/events/${id}/competitions/${id}/competitors/${tid}/roster`, { cache:'no-cache' });
        if (x.rosterChecks[tid] === check && Array.isArray(data?.entries)) {
          x.roster[tid] = data.entries;
          check.ok = true;
        }
      } catch {} finally { check.pending = false; }
    }));
    if (!alive()) return;
    redraw();
  }
  // Before the game, who is on each team's roster in goal: rechecked with the scratches, since call-ups happen on game day
  if (pre && due.length) {
    x.goalies ||= {};
    Promise.all(due.map(async ({ id:tid }) => {
      const { value } = await snapshotJSON(rosterCache, rosterUrl('nhl', tid), 5*60e3);
      x.goalies[tid] = normalizeRoster(value).filter(p => p.pos === 'G');
    }).map(p => p.catch(e => console.warn(e.message)))).then(() => { redraw(); return loadNhlGoalieExtras(g, sides); }).then(redraw);
  }
  // Lines: who was on the ice at even-strength faceoffs (live: new faceoffs every 30 seconds)
  if (nhlLinesDue(x, state, hockeyGoals(hockeyGame(g)))) {
    x.linesBusy = true;
    nhlLoadLines(game, g).catch(() => {}).finally(() => { x.linesBusy = false; redraw(); });
  }
  if (!x.playersStarted) {
    x.playersStarted = true;
    await Promise.all(sides.map(async t => {
      try {
        const d = await getJSON(`${API}/hockey/nhl/teams/${t.id}/athletes/statistics?seasontype=${stype}${season ? `&season=${season}` : ''}`);
        x.players[t.id] = playerGroups(d);
      } catch { x.players[t.id] = {}; }
    }));
    x.playersDone = true;
    if (!alive()) return;
    redraw();
  }
  if (!x.playersDone) return;
  if (game.tab === 'preview') loadNhlLeaderRanks(game, g).catch(e => console.warn(e.message));
  // Career totals for upcoming milestones: everyone who has played this season, as they stood before tonight's game
  // (milestones add tonight's numbers: nhlTonight). Before the final they can't include it; after it ESPN adds the
  // game a while later (see nhlCareerBefore).
  const postseason = Number(stype) === 3;
  if (!x.careerStarted && !(state === 'post' && postseason)) {
    x.careerStarted = true;
    const tonight = state === 'post' ? nhlTonight(g) : {};
    const ids = sides.flatMap(t => Object.values(x.players[t.id] || {}).flat().filter(p => (Number(p.vals.games?.value) || 0) > 0).map(p => p.id));
    runPool([...new Set(ids)], 8, async aid => {
      const d = await getJSON(`${NHL_CORE}/athletes/${aid}/statistics/0`);
      const c = nhlCoreStats(d);
      x.career[aid] = tonight[aid] ? await nhlCareerBefore(aid, c, tonight[aid], season, stype, id) : c;
    }).then(() => { x.careerDone = true; redraw(); });
  }
  if (x.started) return;
  x.started = true;
  const goalieIds = sides.flatMap(t => nhlStreakGoalies(g, t).map(a => a.id));
  const scorers = sides.flatMap(t => nhlSkaters(g, t.id).slice(0, 8).map(p => p.id));
  await Promise.all([...new Set([...scorers, ...goalieIds])].map(async aid => {
    try { x.logs[aid] = await playerGameLog(g, aid); } catch {}
  }));
  x.done = true;
  redraw();
}
const nhlCoreStats = d => { const c = {}; for (const cat of d?.splits?.categories || []) for (const st of cat.stats || []) if (!(st.name in c)) c[st.name] = st.value; return c; };
/* After a final, a player's career totals as they stood before the game. ESPN adds the game to its season and career
   totals a while after the final. His season games in the same feed, against the games his event log says he played
   (tonight's included), say whether it has: equal, and tonight comes back out; one short, and the totals are from
   before the game already. Only for his latest game: an older final's totals include games he's played since. Anything
   else, or a failed request: null (no milestones for him rather than wrong ones). */
async function nhlCareerBefore(aid, career, tonight, season, stype, gameId){
  try {
    const [se, log] = await Promise.all([getJSON(`${NHL_CORE}/seasons/${season}/types/${stype}/athletes/${aid}/statistics/0`),
      getJSON(`${NHL_CORE}/seasons/${season}/athletes/${aid}/eventlog?limit=200`)]);
    const items = (log?.events?.items || []).filter(e => e.played), games = Number(nhlCoreStats(se).games), played = items.length;
    if (!isFinite(games) || !played || !new RegExp(`/events/${gameId}(?:[/?]|$)`).test(items[played - 1].event?.$ref || '')) return null;
    if (played === games + 1) return career;
    if (played !== games) return null;
    return Object.fromEntries(Object.entries(career).map(([k, v]) => [k, typeof v === 'number' && tonight[k] ? v - tonight[k] : v]));
  } catch { return null; }
}
// Keep a season log shared across games. Only the caller's game determines the cutoff.
const seasonGameLogs = new Map(), GAME_LOG_MS = 15*60e3;
function seasonPlayerGameLog(league, season, id, maxAge = GAME_LOG_MS){
  const url = `${pxWeb({ league })}/athletes/${encodeURIComponent(id)}/gamelog${season ? `?season=${encodeURIComponent(season)}` : ''}`;
  return cachedResponse(seasonGameLogs, url, maxAge, async () => {
    const data = await getJSON(url);
    if (Array.isArray(data?.seasonTypes)) return normalizePlayerGameLog(data);
    // ESPN sends only the filters when a player has no games in the selected season.
    if (Array.isArray(data?.filters) && Object.keys(data).length === 1) return [];
    throw new Error('Player game log unavailable');
  });
}
async function playerGameLog(g, id){
  const games = await seasonPlayerGameLog(g.league, g.s.header?.season?.year, id);
  const before = Date.parse(g.comp.date);
  return games.filter(e => e.date < before);
}
function normalizePlayerGameLog(d){
  const names = d.names || [];
  // every season type but the preseason: baseball's log lists the postseason before the regular season
  const types = (d.seasonTypes || []).filter(t => !/preseason|spring/i.test(t.displayName || ''));
  return (types.length ? types : (d.seasonTypes || []).slice(0, 1)).flatMap(t => t.categories || []).flatMap(c => c.events || []).map(e => {
    const m = d.events?.[e.eventId] || {};
    return { id:e.eventId, date:new Date(m.gameDate), teamId:m.team?.id, result:m.gameResult, opp:m.opponent?.abbreviation, at:m.atVs,
             st:Object.fromEntries(names.map((n, i) => [n, e.stats?.[i]])) };
  }).filter(e => !isNaN(e.date)).sort((a, b) => b.date - a.date);
}
const nhlScorers = players => [...(players.team || [])].sort((a, b) => (b.vals.points?.value ?? 0) - (a.vals.points?.value ?? 0));
const nhlSkaters = (g, tid) => nhlScorers(g.nx?.players[tid] || {});
const nhlGoaliesWithGames = players => (players.goalkeeping || []).filter(p => Number(p.vals.games?.value) > 0);
function nhlPlayer(g, tid, aid){
  const P = g.nx?.players[tid] || {};
  const sk = nhlSkaters(g, tid), i = sk.findIndex(p => String(p.id) === String(aid));
  if (i >= 0) return { p:sk[i], goalie:false, teamRank:i + 1 };
  const gk = (P.goalkeeping || []).find(p => String(p.id) === String(aid));
  return gk ? { p:gk, goalie:true } : null;
}
const sv = (p, k) => p?.vals[k]?.displayValue ?? '';
function nhlStatLine(g, tid, aid){
  const f = nhlPlayer(g, tid, aid);
  if (!f) return g.nx?.players[tid] ? 'No games this season' : '';
  const p = f.p;
  if (f.goalie) return `${sv(p, 'games')} GP · ${sv(p, 'wins')}-${sv(p, 'losses')}-${sv(p, 'overtimeLosses') || 0} · ${sv(p, 'savePct')} SV% · ${sv(p, 'avgGoalsAgainst')} GAA`;
  const pts = Number(sv(p, 'points')) || 0;
  return `${sv(p, 'games')} GP · ${sv(p, 'goals')} G, ${sv(p, 'assists')} A, ${pts} PTS${pts ? ` · ${ordinal(f.teamRank)} on team in points` : ''}${sv(p, 'timeOnIcePerGame') ? ` · ${sv(p, 'timeOnIcePerGame')} TOI` : ''}`;
}
const rankText = r => r ? r.replace(/^Tied-/, 'T-') + ' in NHL' : '';
const nhlInjuries = (g, tid) => previewInjuries(g.s.injuries).find(t => String(t.team?.id) === tid)?.injuries || [];
const nhlScratches = (g, tid) => (g.nx?.roster[tid] || []).filter(e => e.scratched);
const NHL_POS_ID = { 1:'C', 2:'LW', 3:'RW', 4:'D', 5:'G', 8:'W' };
// A roster entry's position: from season stats, else ESPN's position id ("…/positions/4" is D)
const nhlRosterPos = (g, tid, e) => nhlPos(g, tid, e.playerId) || NHL_POS_ID[String(e.position?.$ref || '').match(/positions\/(\d+)/)?.[1]] || '';
/* Everyone out tonight in three groups: injured reserve, other injuries (out, day-to-day), and healthy scratches.
   Injured players ESPN also marks scratched stay in their injury group. */
const NHL_OUT_GROUPS = [['ir', 'Injured reserve'], ['out', 'Out'], ['scr', 'Scratched']];
function nhlOutList(g, tid){
  const inj = nhlInjuries(g, tid).map(i => ({ id:String(i.athlete?.id), name:i.athlete?.displayName, short:i.athlete?.shortName || i.athlete?.displayName,
    pos:i.athlete?.position?.abbreviation, tag:injuryStatus(i) || 'Injured', grp:/injured reserve|^ir\b/i.test(injuryStatus(i)) ? 'ir' : 'out',
    why:[i.details?.type, i.details?.detail].filter(Boolean).join(', '), back:i.details?.returnDate }));
  const injIds = new Set(inj.map(i => i.id));
  const scr = nhlScratches(g, tid).filter(e => !injIds.has(String(e.playerId))).map(e => ({ id:String(e.playerId), name:nhlName(g, tid, e.playerId, e.displayName),
    short:e.displayName, pos:nhlRosterPos(g, tid, e), tag:'Scratched', grp:'scr', why:'' }));
  return [...inj, ...scr];
}
function nhlOutIds(g, tid){ return new Set([...nhlInjuries(g, tid).map(i => String(i.athlete?.id)), ...nhlScratches(g, tid).map(e => String(e.playerId))]); }
const nhlName = (g, tid, aid, fallback) => nhlPlayer(g, tid, aid)?.p?.name || fallback || '';
const nhlPos = (g, tid, aid, fallback) => fallback || nhlPlayer(g, tid, aid)?.p?.pos || '';
const shortDate = d => d.toLocaleDateString([], { month:'short', day:'numeric' });
const twoCols = (g, fn) => `<div class="two">${nhlSides(g).map(t => `<div><div class="teamhead" style="font-size:14px">${img(logoOf(t.team), 'logo')}${esc(t.name)}</div>${fn(t)}</div>`).join('')}</div>`;

/* The goalie who started for a team: the only one who has played, or else the one named in net for the first shot
   against it. ESPN's goal plays don't name the goalie, so when goals against came before that first named save and
   two have played, the starter may have been pulled unnamed: then it's unknown (null) rather than a guess. */
function hockeyStarter(m, tid){
  const list = m?.goalies[tid] || [], ids = new Set(list.map(x => x.id)), played = list.filter(x => mins(x.toi) > 0);
  if (played.length === 1) return played[0].id;
  let goalsAgainst = 0;
  for (const p of m?.plays || []) {
    if (p.shootout) break;
    if (p.kind === 'goal' && p.team && p.team !== tid) goalsAgainst++;
    const gk = p.players.find(x => x.role === 'goalie' && ids.has(x.id));
    if (gk) return goalsAgainst && played.length > 1 ? null : gk.id;
  }
  return played.length ? null : list[0]?.id || null;
}
function nhlGoaliesInGame(g){
  const m = hockeyGame(g), body = t => {
    const list = m?.goalies[t.id] || [];
    if (!list.length) return `<div class="empty">No goalies listed yet.</div>`;
    const starter = hockeyStarter(m, t.id);
    const played = x => x.id === starter || mins(x.toi) > 0;
    // with the starter unknown, everyone who played gets no tag rather than a wrong one
    // the starter first, then anyone who came on in relief, then the backup
    const order = [...list].sort((a, b) => (b.id === starter) - (a.id === starter) || played(b) - played(a));
    return `<ul class="pvl">${order.map(x => {
      const tag = x.id === starter ? '<span class="tagx ok">Started</span>' : played(x) && starter ? '<span class="tagx">In relief</span>' : '';
      const pct = x.svPct == null ? '' : ` (${x.svPct.toFixed(3).replace(/^0/, '')})`;
      const tonight = played(x) ? `Tonight: ${x.sv ?? 0}/${x.sa ?? 0} saves${pct}${x.toi ? ` · ${x.toi} TOI` : ''}` : g.state === 'post' ? 'Did not play' : 'Backup';
      const season = nhlStatLine(g, t.id, x.id);
      return `<li><div class="top"><span class="nm">${playerLink('nhl', x.id, esc(x.name))}</span>${tag}</div>
        <div class="meta">${esc(tonight)}</div>${season ? `<div class="meta">${esc(season)}</div>` : ''}</li>`;
    }).join('')}</ul>`;
  };
  return `<div class="box"><h3>Goalies</h3>${twoCols(g, body)}</div>`;
}
/* Each team's goalies before the game. The summary lists goalies by season stats, so it keeps an injured goalie and leaves
   out one who just joined. The team roster (x.goalies) adds and removes players; the injury list takes out anyone who
   won't be back by game day. If that would leave nobody, everyone listed stays. */
function nhlPregameGoalies(g, t){
  const key = String(g.home?.team?.id) === t.id ? 'homeTeam' : 'awayTeam', x = g.nx;
  const listed = (g.s.goalies?.[key]?.athletes || []).map(a => ({ id:String(a.id), name:a.displayName,
    stats:Object.fromEntries((a.statistics || []).map(s => [s.name, s.displayValue])) }));
  const roster = x?.goalies?.[t.id] || [], ids = new Set(listed.map(a => a.id));
  const all = [...listed, ...roster.filter(p => !ids.has(p.id)).map(p => ({ id:p.id, name:p.name, stats:x.goalieSeason?.[p.id], added:true }))].map(a => {
    const i = nhlInjuries(g, t.id).find(i => String(i.athlete?.id) === a.id), rp = roster.find(p => p.id === a.id);
    const injury = i ? injuryStatus(i) || 'Injured' : (injuryActive(rp?.injury) ? '' : rp?.injury || '');
    const back = Date.parse(`${i?.details?.returnDate}T12:00:00Z`);
    const out = /out|reserve|suspen/i.test(injury) && !(back <= Date.parse(g.comp?.date));
    return { ...a, injury, gone:out || (roster.length > 0 && !rp) };
  });
  const here = all.filter(a => !a.gone);
  return here.length ? here : all;
}
/* Runs after each roster check, for whoever can play now. A goalie the summary leaves out gets this season's numbers ({}
   when ESPN has none). Anyone who has played gets his game log, if the first load skipped him (say, he was still injured). */
async function loadNhlGoalieExtras(g, sides){
  const x = g.nx, season = g.s.header?.season?.year, stype = g.s.header?.season?.type || 2;
  x.goalieSeason ||= {};
  await Promise.all(sides.flatMap(t => nhlPregameGoalies(g, t)).map(async a => {
    let stats = a.stats;
    if (a.added && !stats) try {
      const c = nhlCoreStats(await getJSON(`${NHL_CORE}/seasons/${season}/types/${stype}/athletes/${a.id}/statistics/0`));
      stats = x.goalieSeason[a.id] = { ...c, savePct:c.savePct?.toFixed(3).replace(/^0/, ''), avgGoalsAgainst:c.avgGoalsAgainst?.toFixed(2) };
    } catch (e) { stats = x.goalieSeason[a.id] = e.message === 'HTTP 404' ? {} : null; }
    if (Number(stats?.games) > 0 && !x.logs[a.id]) try { x.logs[a.id] = await playerGameLog(g, a.id); } catch {} // the season numbers still show
  }));
}
function nhlGoalies(g){
  if (g.state !== 'pre' && Object.values(hockeyGame(g)?.goalies || {}).some(list => list.length)) return nhlGoaliesInGame(g);
  const x = g.nx;
  const body = t => {
    const list = nhlPregameGoalies(g, t);
    if (!list.length) return `<div class="empty">No goalies listed yet.</div>`;
    const games = a => Number(a.stats?.games) || 0;
    list.sort((a, b) => games(b) - games(a));
    const roster = x?.roster[t.id] || [];
    return `<ul class="pvl">${list.map(a => {
      const r = roster.find(e => String(e.playerId) === a.id), st = a.stats || {}, n = k => Number(st[k]) || 0; // ESPN sometimes writes 10 wins as "10.0"
      const tag = r?.scratched ? 'Scratched' : a.injury;
      const starts = (x?.logs[a.id] || []).filter(e => e.st.gameStarted === '1');
      const last = starts[0];
      const rest = last ? Math.round((new Date(g.comp.date) - last.date) / 864e5) : null;
      const lastTxt = last ? `Last start ${shortDate(last.date)} ${last.at === '@' ? '@' : 'vs'} ${last.opp} (${last.result || '–'}, ${last.st.saves}/${last.st.shotsAgainst} saves)${rest != null ? ` · ${rest} day${rest === 1 ? '' : 's'} before this game` : ''}`
        : games(a) && x?.logs[a.id] ? 'No starts this season' : '';
      const line = !a.stats ? (a.stats === null ? 'Season stats unavailable' : 'Loading stats…') : a.added && !games(a) ? 'No NHL games this season'
        : `${n('games')} GP · ${n('wins')}-${n('losses')}-${n('overtimeLosses')} · ${st.savePct || '–'} SV% · ${st.avgGoalsAgainst || '–'} GAA · ${n('shutouts')} SO`;
      return `<li><div class="top"><span class="nm">${esc(a.name)}</span>${tag ? `<span class="tagx out">${esc(tag)}</span>` : ''}</div>
        <div class="meta">${esc(line)}</div>
        ${lastTxt ? `<div class="meta">${esc(lastTxt)}</div>` : ''}</li>`;
    }).join('')}</ul>`;
  };
  return `<div class="box"><h3>Goalies</h3>${twoCols(g, body)}</div>`;
}
function nhlOutTonight(g){
  const x = g.nx;
  const body = t => {
    // most important first within each group: goalies, then by points
    const weight = r => { const f = nhlPlayer(g, t.id, r.id); return f ? (f.goalie ? 1000 + (Number(sv(f.p, 'games')) || 0) : Number(sv(f.p, 'points')) || 0) : -1; };
    const all = nhlOutList(g, t.id);
    const check = x?.rosterChecks?.[t.id];
    const status = x?.roster[t.id] ? '' : !check || check.pending ? 'Checking for scratches…' : 'Scratch list unavailable.';
    const note = status ? `<div class="meta" style="margin-top:6px">${status}</div>` : '';
    if (!all.length) return `<div class="empty">Nobody listed.</div>${note}`;
    const row = r => {
      const back = r.back ? new Date(r.back + 'T12:00:00') : null;
      const meta = [r.why, back && !isNaN(back) ? `expected back ${shortDate(back)}` : ''].filter(Boolean).join(' · ');
      // the group says it; only an unusual status (day-to-day, questionable) gets its own tag
      const odd = r.grp === 'out' && !/^out$/i.test(r.tag);
      return `<li><div class="top"><span class="nm">${r.grp === 'scr' ? esc(r.name) : playerLink('nhl', r.id, esc(r.name))}</span><span class="small">${esc(r.pos || '')}</span>${odd ? `<span class="tagx">${esc(r.tag)}</span>` : ''}</div>
        ${meta ? `<div class="meta">${esc(meta)}</div>` : ''}<div class="meta">${esc(nhlStatLine(g, t.id, r.id) || 'Loading stats…')}</div></li>`;
    };
    return NHL_OUT_GROUPS.map(([k, label]) => {
      const list = all.filter(r => r.grp === k).sort((a, b) => weight(b) - weight(a));
      return list.length ? `<div class="outblock ${k}"><div class="outgrp ${k}">${esc(label)}</div><ul class="pvl">${list.map(row).join('')}</ul></div>` : '';
    }).join('') + note;
  };
  return `<div class="box"><h3>Out tonight</h3>${twoCols(g, body)}</div>`;
}
// The game summary switches to game leaders at puck drop. Team season stats work in all game states.
function nhlTeamLeaders(g, tid){
  const skaters = nhlSkaters(g, tid);
  return [['goals', 'Goals'], ['assists', 'Assists'], ['points', 'Points']].flatMap(([key, label]) => {
    const value = p => Number(p?.vals[key]?.value ?? -Infinity);
    const player = skaters.reduce((best, p) => value(p) > value(best) ? p : best, null);
    return player ? [{ key, label, player }] : [];
  });
}
async function loadNhlLeaderRanks(game, g){
  const x = game.nx, season = g.s.header?.season?.year;
  g = { ...g, nx:x };
  if (!x?.playersDone || x.rankRequest || !season) return;
  const stype = g.s.header?.season?.type || 2;
  const ids = new Set(nhlSides(g).flatMap(t => nhlTeamLeaders(g, t.id).map(({ player }) => player.id)));
  const missing = [...ids].filter(id => id && !Object.hasOwn(x.ranks, id));
  if (!missing.length) return;
  x.rankRequest = runPool(missing, 4, async aid => {
    const d = await getJSON(`${NHL_CORE}/seasons/${season}/types/${stype}/athletes/${aid}/statistics`);
    const ranks = {};
    for (const c of d.splits?.categories || []) for (const st of c.stats || []) if (st.rankDisplayValue && !(st.name in ranks)) ranks[st.name] = st.rankDisplayValue;
    x.ranks[aid] = ranks;
  }).finally(() => { x.rankRequest = null; });
  await x.rankRequest;
  if (isCurrentGame(game) && game.tab === 'preview') renderGame(game);
}
function nhlLeaders(g){
  const x = g.nx;
  const body = t => {
    const leaders = nhlTeamLeaders(g, t.id);
    if (!leaders.length) return `<div class="empty">${x?.playersDone ? 'Season stats unavailable.' : 'Loading season stats…'}</div>`;
    const out = nhlOutIds(g, t.id);
    return `<ul class="pvl">${leaders.map(({ key, label, player }) => {
      const aid = String(player.id), rank = rankText(x?.ranks[aid]?.[key]);
      return seasonLeaderRow(label, player.name, player.vals[key].displayValue ?? player.vals[key].value, rank, out.has(aid));
    }).join('')}</ul>`;
  };
  const context = g.state === 'pre' ? '' : ' <span class="sub">latest season totals</span>';
  return `<div class="box"><h3>Season leaders${context}</h3>${twoCols(g, body)}</div>`;
}
function consecutiveGames(games, qualifies){
  let count = 0;
  for (const game of games) {
    if (!qualifies(game)) break;
    count++;
  }
  return count;
}
function nhlStreaksFor(evs, goalie, teamRank){
  if (!evs?.length) return [];
  const run = consecutiveGames;
  const N = (e, k) => Number(e.st[k]) || 0;
  const out = [];
  if (goalie) {
    const starts = evs.filter(e => Number(e.st.gameStarted) === 1);
    const w = run(starts, e => e.result === 'W'), nw = run(starts, e => e.result !== 'W');
    if (w >= 3) out.push({ hot:true, kind:'win', n:w, stats:['wins'], text:`won ${w} straight starts` });
    if (nw >= 4) out.push({ hot:false, kind:'winless', n:nw, stats:['wins'], text:`winless in ${nw} straight starts` });
    const SV_STARTS = 3, recent = starts.slice(0, SV_STARTS);
    if (recent.length === SV_STARTS) {
      const pct = recent.reduce((s, e) => s + N(e, 'saves'), 0) / Math.max(1, recent.reduce((s, e) => s + N(e, 'shotsAgainst'), 0));
      const text = `${pct.toFixed(3).replace(/^0/, '')} SV% over his last ${SV_STARTS} starts`;
      if (pct >= .925) out.push({ hot:true, kind:'sv', text });
      if (pct < .880) out.push({ hot:false, kind:'sv', text });
    }
    return out;
  }
  const sum = (n, k) => evs.slice(0, n).reduce((s, e) => s + N(e, k), 0);
  const pts = run(evs, e => N(e, 'points') > 0), gl = run(evs, e => N(e, 'goals') > 0), as = run(evs, e => N(e, 'assists') > 0);
  if (pts >= 3) out.push({ hot:true, kind:'points', n:pts, stats:['points'], text:`${pts}-game point streak (${sum(pts, 'goals')} G, ${sum(pts, 'assists')} A)` });
  if (gl >= 2) out.push({ hot:true, kind:'goals', n:gl, stats:['goals'], text:`goals in ${gl} straight games (${sum(gl, 'goals')} total)` });
  if (as >= 4 && as > pts - 1) out.push({ hot:true, kind:'assists', n:as, stats:['assists'], text:`assists in ${as} straight games` });
  if (teamRank <= 6) {
    const dry = run(evs, e => N(e, 'points') === 0);
    if (dry >= 4) out.push({ hot:false, kind:'noPoints', n:dry, stats:['points'], text:`no points in ${dry} games` });
    const gdry = run(evs, e => N(e, 'goals') === 0);
    if (teamRank <= 3 && gdry >= 8 && dry < 4) out.push({ hot:false, kind:'noGoals', n:gdry, stats:['goals'], text:`no goals in ${gdry} games` });
  }
  const l5 = evs.slice(0, 5);
  // a big last 5 counts even if a point streak just started (a 1- or 2-game streak isn't listed on its own)
  const l5pts = sum(5, 'points'), l5games = l5.filter(e => N(e, 'points') > 0).length;
  if (pts < 3 && l5.length === 5 && l5pts >= 6) out.push({ hot:true, kind:'last5', text:`${l5pts} points in his last 5 games` });
  // scoring in most games without an unbroken streak
  else if (pts < 3 && l5.length === 5 && l5games >= 4) out.push({ hot:true, kind:'last5', text:`points in ${l5games} of his last 5 games (${l5pts} total)` });
  return out;
}
// Goalies to check: the preview's goalie list, or (once the game starts) each team's goalies with games this season
function nhlStreakGoalies(g, t){
  if (g.state === 'pre') { const list = nhlPregameGoalies(g, t); if (list.length) return list; }
  const key = String(g.home?.team?.id) === t.id ? 'homeTeam' : 'awayTeam';
  const pre = (g.s.goalies?.[key]?.athletes || []).map(a => ({ id:String(a.id), name:a.displayName }));
  return pre.length ? pre : nhlGoaliesWithGames(g.nx?.players[t.id] || {}).map(p => ({ id:String(p.id), name:p.name }));
}
// What tonight's game has done to a streak so far: { cls, text } or null
function nhlStreakTonight(g, tid, r, tn){
  const live = g.state === 'in', won = g.byId(tid)?.winner;
  const ext = n => ({ cls:'ok', text:`extended to ${n + 1} tonight` }), ended = n => ({ cls:'out', text:`ended at ${n} tonight` });
  const add = k => tn?.[k] || 0;
  switch (r.kind) {
    case 'points': case 'goals': case 'assists':
      return add(r.kind) ? ext(r.n) : live ? { cls:'', text:`no ${r.kind === 'points' ? 'points' : r.kind} yet tonight` } : ended(r.n);
    case 'noPoints': case 'noGoals': {
      const k = r.kind === 'noPoints' ? 'points' : 'goals';
      return add(k) ? { cls:'ok', text:`snapped tonight (${add(k)} ${add(k) === 1 ? k.replace(/s$/, '') : k})` } : live ? { cls:'', text:'still looking tonight' } : { cls:'out', text:`now ${r.n + 1} games` };
    }
    case 'last5': return add('points') ? { cls:'ok', text:`+${add('points')} tonight` } : null;
    case 'win': return live ? null : won ? ext(r.n) : ended(r.n);
    case 'winless': return live ? null : won ? { cls:'ok', text:'snapped with a win tonight' } : { cls:'out', text:`now ${r.n + 1} starts` };
    case 'sv': return tn?.shotsAgainst ? { cls:'', text:`${(tn.saves / tn.shotsAgainst).toFixed(3).replace(/^0/, '')} tonight (${tn.saves}/${tn.shotsAgainst})` } : null;
  }
  return null;
}
function previewStreakThrough(logs){
  const latest = Object.values(logs || {}).map(l => l[0]?.date).filter(Boolean).sort((a, b) => b - a)[0];
  return latest ? ` <span class="sub">Through ${esc(shortDate(latest))}</span>` : '';
}
function nhlStreaks(g){
  const x = g.nx, pre = g.state === 'pre', tonight = nhlTonight(g);
  const body = t => {
    if (!x?.done) return `<div class="empty">Checking recent games…</div>`;
    const out = nhlOutIds(g, t.id);
    const rows = [];
    nhlSkaters(g, t.id).slice(0, 8).forEach((p, i) => { for (const s2 of nhlStreaksFor(x.logs[p.id], false, i + 1)) rows.push({ name:p.name, pos:p.pos, id:String(p.id), ...s2 }); });
    for (const a of nhlStreakGoalies(g, t)) for (const s2 of nhlStreaksFor(x.logs[a.id], true)) rows.push({ name:a.name, pos:'G', id:a.id, ...s2 });
    // once the game is on, only players who are playing tonight
    const shown = pre ? rows : rows.filter(r => tonight[r.id]);
    if (!shown.length) return `<div class="empty">No notable streaks${pre ? '' : ' among tonight’s players'}.</div>`;
    shown.sort((a, b) => b.hot - a.hot);
    // one row per player and kind (hot or cold), each streak on its own line with what tonight has done to it
    const players = [];
    for (const r of shown) {
      const have = players.find(x => x.id === r.id && x.hot === r.hot);
      have ? have.list.push(r) : players.push({ ...r, list:[r] });
    }
    return `<ul class="pvl">${players.map(pl => {
      const lines = pl.list.map(r => {
        const tn = pre ? null : nhlStreakTonight(g, t.id, r, tonight[r.id]);
        return `<div class="meta">${esc(r.text)}${pre ? '' : ' coming into tonight'}${tn ? ` <span class="tagx ${tn.cls}">${esc(tn.text)}</span>` : ''}</div>`;
      }).join('');
      return `<li><div class="top"><span class="tagx ${pl.hot ? 'hot' : 'cold'}">${pl.hot ? 'Hot' : 'Cold'}</span><span class="nm">${esc(pl.name)}</span><span class="small">${esc(pl.pos || '')}</span>${pre && out.has(pl.id) ? '<span class="tagx out">Out</span>' : ''}</div>${lines}</li>`;
    }).join('')}</ul>`;
  };
  return `<div class="box"><h3>Streaks${pre ? previewStreakThrough(x?.logs) : ''}</h3>${twoCols(g, body)}</div>`;
}
function seriesResult(league, away, home){
  const sides = [away, home];
  const winnerId = playoffWinner(sides);
  const winner = winnerId && sides.find(side => playoffTeamId(side) === winnerId);
  if (!winner) {
    return num(scoreOf(away.score)) === num(scoreOf(home.score))
      ? `<span class="tagx">${leagueOf(league).draws ? 'Draw' : 'Tie'}</span>` : '';
  }
  const mine = sides.filter(side => isMine(league, playoffTeamId(side)));
  const abbr = side => side.team?.abbreviation || side.team?.shortDisplayName || side.team?.displayName || '';
  if (mine.length !== 1) return `<span class="tagx">${esc(abbr(winner))} wins</span>`;
  const won = winner === mine[0];
  return `<span class="tagx ${won ? 'ok' : 'out'}">${esc(abbr(mine[0]))} ${won ? 'win' : 'loss'}</span>`;
}
function previewSeries(g){
  const series = g.s.seasonseries || [];
  const ser = (g.playoff && series.find(x => x.type === 'playoff')) || series.find(x => x.type === 'season') || series[0];
  if (!ser) return '';
  const rows = (ser.events || []).map(e => {
    const here = String(e.id) === String(g.id), cs = e.competitors || [];
    const h = here ? g.home : cs.find(c => c.homeAway === 'home'), a = here ? g.away : cs.find(c => c.homeAway === 'away');
    const d = new Date(e.date), st = (here ? g.st : e.statusType) || {};
    const state = st.state || e.status || (st.completed ? 'post' : '');
    const done = here ? g.officialFinal : isConfirmedFinal({ ...st, state, completed:st.completed ?? state === 'post' }, h, a);
    const detail = st.shortDetail || st.detail || '';
    const extra = detail.match(/\b(?:SO|\d*OT)\b/)?.[0];
    const matchup = `${a?.team?.abbreviation || 'TBD'} @ ${h?.team?.abbreviation || 'TBD'}`;
    const score = done ? `${a.team?.abbreviation || 'TBD'} ${scoreOf(a.score)} – ${h.team?.abbreviation || 'TBD'} ${scoreOf(h.score)}${extra ? ' ' + extra : ''}` : matchup;
    const when = done ? fmtDay(d) : `${fmtDay(d)}, ${fmtTime(d)}`;
    const result = done ? seriesResult(g.league, a, h) : '';
    const status = here ? '<span class="tagx hot">This game</span>'
      : done ? '' : `<span class="tagx">${esc(state === 'in' ? 'Live' : state === 'post' ? st.description || 'Final' : 'Upcoming')}</span>`;
    const inner = `<div class="top"><span class="nm">${esc(score)}</span>${result}${status}</div><div class="meta">${esc(when)}</div>`;
    return `<li>${here || !done ? inner : `<a href="#/g/${esc(g.league)}/${esc(e.id)}">${inner}</a>`}</li>`;
  }).join('');
  const summary = ser.type === 'playoff' ? playoffSeriesStatus(g, g.playoff) : ser.summary || '';
  return `<div class="box"><h3>${ser.type === 'playoff' ? 'Playoff series' : 'Season series'} <span class="sub">${esc(summary)}${ser.totalCompetitions ? ` · ${ser.totalCompetitions} meetings` : ''}</span></h3><ul class="pvl">${rows}</ul></div>`;
}
function previewInfo(g){
  const s = g.s, date = new Date(g.comp.date), odds = s.pickcenter?.[0];
  return `<div class="box"><h3>Game info</h3><dl class="kv">
    <dt>Start</dt><dd>${esc(fmtDay(date))}, ${esc(fmtTime(date))}</dd>
    ${s.gameInfo?.venue?.fullName ? `<dt>Venue</dt><dd>${esc(s.gameInfo.venue.fullName)}${s.gameInfo.venue.address?.city ? ', ' + esc(s.gameInfo.venue.address.city) : ''}</dd>` : ''}
    ${bcOf(g.comp) ? `<dt>TV</dt><dd>${esc(bcOf(g.comp))}</dd>` : ''}
    ${odds?.details ? `<dt>Line</dt><dd>${esc(odds.details)}${odds.overUnder ? ` · O/U ${esc(odds.overUnder)}` : ''}</dd>` : ''}
  </dl></div>`;
}
function nhlPreview(g){
  return [previewInfo(g), previewMatchup(g), nhlGoalies(g),
    nhlOutTonight(g), nhlLeaders(g), nhlStreaks(g), nhlMilestones(g), previewSeries(g)].join('');
}
// Box score footer: each team's scratches, once ESPN lists them.
// Box score footer: who's out for each team, by group, with positions
function nhlScratchNote(g){
  const last = r => String(r.short || r.name || '').replace(/^[A-Z][a-z]?\.\s*/, '');
  const parts = nhlSides(g).map(t => {
    const all = nhlOutList(g, t.id);
    const groups = NHL_OUT_GROUPS.map(([k, label]) => {
      const list = all.filter(r => r.grp === k);
      return list.length ? `<span class="outlbl ${k}">${esc(label === 'Injured reserve' ? 'IR' : label)}</span> ${esc(list.map(r => `${last(r)}${r.pos ? ' ' + r.pos : ''}`).join(', '))}` : '';
    }).filter(Boolean);
    return groups.length ? `<div><b>${esc(t.abbr)}</b> ${groups.join(' · ')}</div>` : '';
  }).filter(Boolean);
  return parts.length ? `<div class="note outnote">${parts.join('')}</div>` : '';
}

/* ---------- Rich previews: basketball (NBA, WNBA) and football (NFL, college) ----------
   The hockey preview's ideas for other sports: injured players with their season numbers and team rank, season
   leaders with league ranks, streaks from game logs, career milestones within reach, and the season series.
   Data: each team's player stats (site API), league ranks and career totals (ESPN core API), game logs (site.web). */
const pxCore = g => `https://sports.core.api.espn.com/v2/sports/${SPORT[g.league]}/leagues/${g.league}`;
const pxWeb = g => `https://site.web.api.espn.com/apis/common/v3/sports/${SPORT[g.league]}/${g.league}`;
const pxBall = g => sportOf(g.league)?.key === 'basketball';
const pxBase = g => sportOf(g.league)?.key === 'baseball';
const PX_LEAGUE = { nba:'NBA', wnba:'WNBA', nfl:'NFL', 'college-football':'FBS', mlb:'MLB' };
const pxSides = g => [g.away, g.home].filter(Boolean).map(c => ({ id:String(c.team?.id), abbr:c.team?.abbreviation, name:c.team?.displayName, team:c.team }))
  .sort((a, b) => isMine(g.league, b.id) - isMine(g.league, a.id));
const pxCols = (g, fn) => `<div class="two">${pxSides(g).map(t => `<div><div class="teamhead" style="font-size:14px">${img(logoOf(t.team), 'logo')}${esc(t.name)}</div>${fn(t)}</div>`).join('')}</div>`;
const pxN = (p, k) => Number(p?.vals[k]?.value ?? String(p?.vals[k]?.displayValue ?? '').replace(/,/g, '')) || 0;
const pxD = (p, k) => p?.vals[k]?.displayValue ?? '';
// Football: each player's main category and its headline stat
const PX_FB = [['passing', 'passingYards', 'passing yards'], ['rushing', 'rushingYards', 'rushing yards'], ['receiving', 'receivingYards', 'receiving yards'],
               ['defensive', 'totalTackles', 'tackles'], ['kicking', 'totalKickingPoints', 'kicking points']];
// Leader categories in the game summary → the stat name ESPN ranks
const PX_RANK_STAT = { pointsPerGame:'avgPoints', assistsPerGame:'avgAssists', reboundsPerGame:'avgRebounds' };
const pxRankStat = c => PX_RANK_STAT[c.name] || c.name;

// Loads the preview's side data into game.px
async function pxLoad(game, g){
  const season = g.s.header?.season?.year, stype = g.s.header?.season?.type || 2;
  const x = game.px ||= { players:{}, playerErrors:new Set(), ranks:{}, rankFallbackErrors:new Set(), logs:{}, career:{},
    playersDone:false, done:false, careerDone:false };
  const redraw = () => { if (isCurrentGame(game)) renderGame(game); };

  x.playerRequest ||= Promise.all(pxSides(g).filter(t => !Object.hasOwn(x.players, t.id)).map(async t => {
    try {
      const d = await getJSON(`${API}/${SPORT[g.league]}/${g.league}/teams/${t.id}/athletes/statistics?seasontype=${stype}${season ? `&season=${season}` : ''}`);
      x.players[t.id] = playerGroups(d);
      x.playerErrors.delete(t.id);
    } catch { x.playerErrors.add(t.id); }
  })).finally(() => { x.playerRequest = null; });
  await x.playerRequest;
  x.playersDone = true;
  if (!isCurrentGame(game)) return;
  redraw();

  // Player stats can recover while an earlier batch is still fetching ranks or career totals.
  if (x.detailsRequest) await x.detailsRequest;
  if (!isCurrentGame(game) || x.detailsRequest) return;
  x.detailsRequest = pxLoadDetails(game, { ...gameCtx(game), px:x }, x, redraw).finally(() => { x.detailsRequest = null; });
  await x.detailsRequest;
}

async function pxLoadDetails(game, g, x, redraw){
  const sides = pxSides(g), season = g.s.header?.season?.year, stype = Number(g.s.header?.season?.type) || 2;
  const leaderStats = new Map();
  for (const t of g.s.leaders || []) for (const c of t.leaders || []) {
    const id = c.leaders?.[0]?.athlete?.id;
    if (id == null) continue;
    const aid = String(id);
    if (!leaderStats.has(aid)) leaderStats.set(aid, new Set());
    leaderStats.get(aid).add(pxRankStat(c));
  }
  const cands = [...new Set(sides.flatMap(t => pxCandidates(g, t.id).map(c => String(c.p.id))))];
  await Promise.all([
    runPool([...leaderStats.keys()].filter(aid => !Object.hasOwn(x.ranks, aid) || x.rankFallbackErrors.has(aid)), 6, async aid => {
      const ranksFor = async type => {
        const d = await getJSON(`${pxCore(g)}/seasons/${season}/types/${type}/athletes/${aid}/statistics`);
        const r = {};
        for (const c of d.splits?.categories || []) for (const st of c.stats || []) if (st.rankDisplayValue && !(st.name in r)) r[st.name] = st.rankDisplayValue;
        return r;
      };
      // ESPN can omit a rank or the entire statistics record outside the regular season.
      const r = x.ranks[aid] ?? await ranksFor(stype).catch(error => {
        if (stype !== 2 && error.message === 'HTTP 404') return {};
        throw error;
      });
      x.ranks[aid] = r;
      if (stype !== 2 && [...leaderStats.get(aid)].some(stat => !r[stat])) {
        // Keep the known ranks and retry only the fallback if it fails.
        x.rankFallbackErrors.add(aid);
        x.ranks[aid] = { ...await ranksFor(2), ...r };
        x.rankFallbackErrors.delete(aid);
      }
    }),
    runPool(cands.filter(aid => !Object.hasOwn(x.logs, aid)), 8, async aid => {
      x.logs[aid] = await playerGameLog(g, aid);
    }),
  ]);
  x.done = true;
  redraw();
  if (!isCurrentGame(game) || !leagueOf(g.league).careerMilestones || game.tab !== 'preview') return; // milestones are for the preview
  const ids = [...new Set(sides.flatMap(t => pxMilestonePlayers(g, t.id).map(p => String(p.id))))];
  await runPool(ids.filter(aid => !Object.hasOwn(x.career, aid)), 8, async aid => {
    const d = await getJSON(`${pxCore(g)}/athletes/${aid}/statistics/0`);
    const c = {};
    for (const cat of d.splits?.categories || []) for (const st of cat.stats || []) if (!(st.name in c)) c[st.name] = st.value;
    x.career[aid] = c;
  });
  x.careerDone = true;
  redraw();
}
// Players worth checking for streaks: basketball's top 8 scorers; football's QB, top 2 rushers, top 4 receivers and top 2 pass rushers
function pxCandidates(g, tid){
  return pxStreakCandidates(g.league, g.px?.players[tid] || {}, pxOutIds(g, tid));
}
function pxStreakCandidates(league, P, out = new Set()){
  const top = (cat, k, n, role) => [...(P[cat] || [])].sort((a, b) => pxN(b, k) - pxN(a, k)).filter(p => pxN(p, k) > 0 && !out.has(String(p.id))).slice(0, n).map((p, i) => ({ p, role, rank:i + 1 }));
  return sportOrDefaults(league).pxStreakRoles(top);
}
function pxMilestonePlayers(g, tid){
  const P = g.px?.players[tid] || {};
  if (pxBase(g)) return [];
  if (pxBall(g)) return (P.game || []).filter(p => pxN(p, 'gamesPlayed') > 0);
  const by = (cat, k, n) => [...(P[cat] || [])].sort((a, b) => pxN(b, k) - pxN(a, k)).slice(0, n);
  return [...by('passing', 'passingYards', 2), ...by('rushing', 'rushingYards', 3), ...by('receiving', 'receivingYards', 5), ...by('defensive', 'sacks', 4)];
}
// A player's season line and where he ranks on his team
function pxPlayer(g, tid, aid){
  const P = g.px?.players[tid] || {};
  if (pxBall(g)) {
    const rows = [...(P.game || [])].sort((a, b) => pxN(b, 'avgPoints') - pxN(a, 'avgPoints'));
    const i = rows.findIndex(p => String(p.id) === String(aid));
    if (i < 0) return null;
    const p = rows[i];
    return { p, rank:i + 1, line:`${pxD(p, 'gamesPlayed')} GP · ${pxD(p, 'avgPoints')} PTS, ${pxD(p, 'avgRebounds')} REB, ${pxD(p, 'avgAssists')} AST · ${ordinal(i + 1)} on team in scoring` };
  }
  if (pxBase(g)) {
    const bat = [...(P.batting || [])].sort((a, b) => pxN(b, 'OPS') - pxN(a, 'OPS')), pit = [...(P.pitching || [])].sort((a, b) => pxN(b, 'innings') - pxN(a, 'innings'));
    const bi = bat.findIndex(p => String(p.id) === String(aid)), pi = pit.findIndex(p => String(p.id) === String(aid));
    if (pi >= 0 && (bi < 0 || pxN(pit[pi], 'innings') >= 10)) { const p = pit[pi]; return { p, rank:pi + 1, line:`${pxD(p, 'gamesPlayed')} G · ${pxD(p, 'wins')}-${pxD(p, 'losses')}, ${pxD(p, 'ERA')} ERA, ${pxD(p, 'strikeouts')} K in ${pxD(p, 'innings')} IP` }; }
    if (bi >= 0) { const p = bat[bi]; return { p, rank:bi + 1, line:`${pxD(p, 'gamesPlayed')} G · ${pxD(p, 'avg')} AVG, ${pxD(p, 'homeRuns')} HR, ${pxD(p, 'RBIs')} RBI, ${pxD(p, 'OPS')} OPS` }; }
    return null;
  }
  let best = null;
  for (const [cat, k, label] of PX_FB) {
    const rows = [...(P[cat] || [])].sort((a, b) => pxN(b, k) - pxN(a, k));
    const i = rows.findIndex(p => String(p.id) === String(aid));
    if (i < 0 || !pxN(rows[i], k)) continue;
    if (cat === 'defensive' && pxN(rows[i], 'totalTackles') < 5 && !pxN(rows[i], 'sacks')) continue; // incidental
    if (!best || i < best.rank - 1) best = { p:rows[i], cat, rank:i + 1, label };
  }
  if (!best) return null;
  const p = best.p, v = k => pxD(p, k) || '0';
  const line = { passing:`${v('completions')}/${v('passingAttempts')}, ${v('passingYards')} yds, ${v('passingTouchdowns')} TD, ${v('interceptions')} INT`,
    rushing:`${v('rushingAttempts')} car, ${v('rushingYards')} yds, ${v('rushingTouchdowns')} TD`,
    receiving:`${v('receptions')} rec, ${v('receivingYards')} yds, ${v('receivingTouchdowns')} TD`,
    defensive:`${v('totalTackles')} tackles, ${v('sacks')} sack${v('sacks') === '1' ? '' : 's'}, ${v('interceptions')} INT`,
    kicking:`${v('fieldGoalsMade')}/${v('fieldGoalAttempts')} FG, ${v('totalKickingPoints')} pts` }[best.cat];
  return { p, rank:best.rank, line:`${line} · ${ordinal(best.rank)} on team in ${best.label}` };
}
function pxOut(g){
  const inj = previewInjuries(g.s.injuries);
  if (!inj.length) return '';
  const body = t => {
    const px = g.px;
    const statsStatus = px?.playerErrors.has(t.id) ? 'Season stats unavailable' :
      px && Object.hasOwn(px.players, t.id) ? 'No stats this season' : 'Loading stats…';
    const list = (inj.find(x => String(x.team?.id) === t.id)?.injuries || []).map(i => {
      const f = pxPlayer(g, t.id, i.athlete?.id);
      const status = injuryStatus(i) || 'Injured';
      return { i, f, status, grp:injuryGroup(status), w:f ? (pxBall(g) ? pxN(f.p, 'avgPoints') : 100 - f.rank) : -1 };
    }).sort((a, b) => b.w - a.w); // the biggest contributors first within each group
    if (!list.length) return `<div class="empty">Nobody listed.</div>`;
    // grouped like the team page's injury report: injured reserve, out, day-to-day, other
    return injuryBlocks(list, ({ i, f, status, grp }) => {
      const back = i.details?.returnDate ? new Date(i.details.returnDate + 'T12:00:00') : null;
      const meta = [injuryWhat(i.details), back && !isNaN(back) ? `expected back ${shortDate(back)}` : ''].filter(Boolean).join(' · ');
      const tag = injuryTag(grp, status);
      return `<li><div class="top"><span class="nm">${playerLink(g.league, i.athlete?.id, esc(i.athlete?.displayName))}</span><span class="small">${esc(i.athlete?.position?.abbreviation || '')}</span>${tag ? `<span class="tagx">${esc(tag)}</span>` : ''}</div>
        ${meta ? `<div class="meta">${esc(meta)}</div>` : ''}<div class="meta">${esc(f ? f.line : statsStatus)}</div></li>`;
    });
  };
  return `<div class="box"><h3>Injury report</h3>${pxCols(g, body)}</div>`;
}
const pxOutIds = (g, tid) => new Set((previewInjuries(g.s.injuries).find(x => String(x.team?.id) === tid)?.injuries || [])
  .filter(i => /out|reserve|doubtful/i.test(injuryStatus(i))).map(i => String(i.athlete?.id)));
function pxLeaders(g){
  const L = g.s.leaders || [];
  if (!L.length) return '';
  const x = g.px, lg = PX_LEAGUE[g.league] || leagueLabel(g.league);
  const body = t => {
    const tl = L.find(z => String(z.team?.id) === t.id), out = pxOutIds(g, t.id);
    return `<ul class="pvl">${(tl?.leaders || []).map(c => {
      const top = c.leaders?.[0]; if (!top) return '';
      const aid = String(top.athlete?.id), rk = x?.ranks[aid]?.[pxRankStat(c)];
      const rank = rk ? `${rk.replace(/^Tied-/, 'T-')} in ${lg}` : x?.done ? '' : '…';
      return seasonLeaderRow(c.displayName, top.athlete?.displayName, top.displayValue, rank, out.has(aid));
    }).join('')}</ul>`;
  };
  return `<div class="box"><h3>Season leaders</h3>${pxCols(g, body)}</div>`;
}
// Streaks from game logs (games played, newest first). Each has a kind (and a length n for an unbroken run), so a
// live game can say what it has done to it.
const PX_N = (e, k) => { const v = e.st[k]; if (v == null) return 0; const n = parseFloat(String(v).split('-')[0]); return isNaN(n) ? 0 : n; };
function pxStreaksFor(g, c){
  return pxStreakRows(g.px?.logs[String(c.p.id)] || [], c);
}
function pxStreakAppearances(evs, role){
  if (role === 'ball') return evs.filter(e => PX_N(e, 'minutes') > 0);
  if (role === 'bat') return evs.filter(e => PX_N(e, 'atBats') + PX_N(e, 'walks') + PX_N(e, 'hitByPitch') > 0);
  return evs;
}
function pxStreakRows(evs, c){
  const N = PX_N;
  evs = pxStreakAppearances(evs, c.role);
  if (!evs.length) return [];
  const run = f => consecutiveGames(evs, f);
  const avg = (n, f) => evs.slice(0, n).reduce((s2, e) => s2 + f(e), 0) / Math.min(n, evs.length);
  const out = [], push = (hot, kind, n, text, stats, min) => out.push({ hot, kind, n, text, stats, min });
  if (c.role === 'ball') {
    const pts = e => N(e, 'points');
    const doubleDouble = ['points', 'totalRebounds', 'assists', 'steals', 'blocks'];
    const threes = 'threePointFieldGoalsMade-threePointFieldGoalsAttempted';
    const dd = e => doubleDouble.filter(k => N(e, k) >= 10).length >= 2;
    const r20 = run(e => pts(e) >= 20), rdd = run(dd), r3 = run(e => N(e, threes) >= 3);
    if (r20 >= 3) push(true, 'pts20', r20, `20+ points in ${r20} straight games`, ['points']);
    if (rdd >= 3) push(true, 'dd', rdd, `double-doubles in ${rdd} straight games`, doubleDouble, 10);
    if (r3 >= 4) push(true, 'threes', r3, `3+ threes in ${r3} straight games`, [threes]);
    const season = pxN(c.p, 'avgPoints'), l5 = avg(5, pts);
    if (evs.length >= 5 && season >= 8 && l5 - season >= 5 && r20 < 3) push(true, 'ptsAvg', 0, `averaging ${l5.toFixed(1)} points over his last 5 (${season.toFixed(1)} this season)`);
    if (evs.length >= 5 && c.rank <= 5 && season - l5 >= 5) push(false, 'ptsAvg', 0, `averaging ${l5.toFixed(1)} points over his last 5 (${season.toFixed(1)} this season)`);
    return out;
  }
  if (c.role === 'bat') {
    const onBase = ['hits', 'walks', 'hitByPitch'];
    const rh = run(e => N(e, 'hits') > 0), rob = run(e => onBase.some(k => N(e, k) > 0)), rhr = run(e => N(e, 'homeRuns') > 0), dry = run(e => !N(e, 'hits'));
    if (rh >= 6) push(true, 'hits', rh, `${rh}-game hitting streak`, ['hits']);
    if (rob >= 10 && rob > rh + 2) push(true, 'onBase', rob, `on base in ${rob} straight games`, onBase, 1);
    if (rhr >= 2) push(true, 'hr', rhr, `home runs in ${rhr} straight games`, ['homeRuns']);
    const l7 = evs.slice(0, 7), ab = l7.reduce((t, e) => t + N(e, 'atBats'), 0), h = l7.reduce((t, e) => t + N(e, 'hits'), 0);
    if (l7.length === 7 && ab >= 20 && h / ab >= .400 && rh < 6) push(true, 'hitsAvg', 0, `${h} for ${ab} (${(h / ab).toFixed(3).replace(/^0/, '')}) over his last 7 games`);
    if (c.rank <= 5 && dry >= 4) push(false, 'noHits', dry, `hitless in ${dry} straight games`, ['hits']);
    else if (c.rank <= 5 && l7.length === 7 && ab >= 20 && h / ab < .150) push(false, 'hitsAvg', 0, `${h} for ${ab} over his last 7 games`);
    return out;
  }
  if (c.role === 'sp') {
    // his last three outings, short ones included (ESPN's log doesn't mark starts; these are pitchers who start)
    const starts = evs.slice(0, 3);
    if (starts.length === 3) {
      const ip = starts.reduce((t, e) => t + Math.floor(N(e, 'innings')) + (N(e, 'innings') % 1) * 10 / 3, 0), er = starts.reduce((t, e) => t + N(e, 'earnedRuns'), 0), era = ip ? er * 9 / ip : 0;
      if (era <= 1.5) push(true, 'era', 0, `${era.toFixed(2)} ERA over his last 3 starts (${er} ER in ${Math.round(ip)} IP)`);
      if (era >= 6.5) push(false, 'era', 0, `${era.toFixed(2)} ERA over his last 3 starts (${er} ER in ${Math.round(ip)} IP)`);
    }
    return out;
  }
  const touchdowns = ['rushingTouchdowns', 'receivingTouchdowns'];
  if (c.role === 'qb') {
    const r300 = run(e => N(e, 'passingYards') >= 300), r2 = run(e => N(e, 'passingTouchdowns') >= 2), clean = run(e => !N(e, 'interceptions')), picks = run(e => N(e, 'interceptions') >= 1);
    if (r300 >= 2) push(true, 'pass300', r300, `300+ passing yards in ${r300} straight games`, ['passingYards']);
    if (r2 >= 3) push(true, 'tdPass2', r2, `2+ TD passes in ${r2} straight games`, ['passingTouchdowns']);
    if (clean >= 4) push(true, 'noInt', clean, `no interceptions in ${clean} straight games`, ['interceptions']);
    if (picks >= 3) push(false, 'int', picks, `an interception in ${picks} straight games`, ['interceptions']);
  } else if (c.role === 'rb' || c.role === 'wr') {
    const k = c.role === 'rb' ? 'rushingYards' : 'receivingYards', what = c.role === 'rb' ? 'rushing' : 'receiving';
    const r100 = run(e => N(e, k) >= 100), rtd = run(e => touchdowns.some(stat => N(e, stat) > 0));
    if (r100 >= 2) push(true, c.role === 'rb' ? 'rush100' : 'rec100', r100, `100+ ${what} yards in ${r100} straight games`, [k]);
    if (rtd >= 3) push(true, 'td', rtd, `a touchdown in ${rtd} straight games`, touchdowns, 1);
    const gp = pxN(c.p, 'gamesPlayed'), season = gp ? pxN(c.p, k) / gp : 0, l3 = avg(3, e => N(e, k));
    if (c.rank === 1 && evs.length >= 3 && season >= 50 && l3 <= season * .5) push(false, c.role === 'rb' ? 'rushAvg' : 'recAvg', 0, `${Math.round(l3)} ${what} yards a game over his last 3 (${Math.round(season)} this season)`);
  } else if (c.role === 'def') {
    const rs = run(e => N(e, 'sacks') > 0);
    if (rs >= 3) push(true, 'sack', rs, `a sack in ${rs} straight games`, ['sacks']);
  }
  return out;
}
// Tonight's numbers for each player in the box score: { athleteId: { stat: value } } (made-attempted pairs: made).
// Stats with the same name in two categories are kept apart: a pitcher's hits allowed (p_hits), a defender's
// interceptions (def_interceptions) and a quarterback's sacks taken (passing_sacks…).
const pxStatKey = (cat, k) => cat.type === 'pitching' ? 'p_' + k : cat.name === 'interceptions' ? 'def_' + k : cat.name === 'passing' && /^sacks/.test(k) ? 'passing_' + k : k;
function pxTonight(g){
  const out = {};
  for (const t of g.s.boxscore?.players || []) for (const cat of t.statistics || []) {
    const keys = (cat.keys || []).map(k => pxStatKey(cat, k));
    for (const a of cat.athletes || []) {
      if (!a.athlete?.id || a.didNotPlay) continue;
      const r = out[String(a.athlete.id)] ||= {};
      keys.forEach((k, i) => { const n = parseFloat(String(a.stats?.[i] ?? '').split('-')[0]); if (!isNaN(n)) r[k] = (r[k] || 0) + n; });
      if (cat.type) r['_' + cat.type] = 1; // baseball: batted or pitched tonight
    }
  }
  return out;
}
// What tonight's game has done to a streak so far: { cls, text } or null
function pxStreakTonight(g, tid, r, tn){
  if (!tn) return null;
  const live = g.state === 'in', v = k => tn[k] || 0;
  const ext = () => ({ cls:'ok', text:`extended to ${r.n + 1} tonight` }), ended = () => ({ cls:'out', text:`ended at ${r.n} tonight` });
  const sofar = (k, unit) => ({ cls:'', text:`${v(k)} ${unit} so far tonight` });
  // a run that tonight extends once it reaches a mark, and ends if the game finishes short of it
  const mark = (ok, unitKey, unit) => ok ? ext() : live ? sofar(unitKey, unit) : ended();
  const dd = ['points', 'rebounds', 'assists', 'steals', 'blocks'].filter(k => v(k) >= 10).length >= 2;
  switch (r.kind) {
    case 'pts20': return mark(v('points') >= 20, 'points', 'points');
    case 'dd': return dd ? ext() : live ? null : ended();
    case 'threes': return mark(v('threePointFieldGoalsMade-threePointFieldGoalsAttempted') >= 3, 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'threes');
    case 'ptsAvg': return { cls:'', text:`${v('points')} tonight` };
    case 'hits': return mark(v('hits') > 0, 'hits', 'hits');
    case 'onBase': return v('hits') + v('walks') > 0 ? ext() : live ? { cls:'', text:'not on base yet tonight' } : ended();
    case 'hr': return v('homeRuns') ? ext() : live ? { cls:'', text:'no home run yet tonight' } : ended();
    case 'hitsAvg': return { cls:'', text:`${v('hits')} for ${v('atBats')} tonight` };
    case 'noHits': return v('hits') ? { cls:'ok', text:`snapped tonight (${v('hits')} hit${v('hits') === 1 ? '' : 's'})` } : live ? { cls:'', text:'still looking tonight' } : { cls:'out', text:`now ${r.n + 1} games` };
    case 'era': return tn._pitching ? { cls:'', text:`${v('p_earnedRuns')} ER in ${v('p_fullInnings.partInnings')} IP tonight` } : null;
    case 'pass300': return mark(v('passingYards') >= 300, 'passingYards', 'passing yards');
    case 'tdPass2': return mark(v('passingTouchdowns') >= 2, 'passingTouchdowns', 'TD passes');
    case 'noInt': return v('interceptions') ? ended() : live ? { cls:'', text:'none yet tonight' } : ext();
    case 'int': return v('interceptions') ? { cls:'out', text:`now ${r.n + 1} straight` } : live ? { cls:'', text:'none yet tonight' } : { cls:'ok', text:'snapped tonight' };
    case 'rush100': return mark(v('rushingYards') >= 100, 'rushingYards', 'rushing yards');
    case 'rec100': return mark(v('receivingYards') >= 100, 'receivingYards', 'receiving yards');
    case 'td': return v('rushingTouchdowns') + v('receivingTouchdowns') ? ext() : live ? { cls:'', text:'no touchdown yet tonight' } : ended();
    case 'rushAvg': return { cls:'', text:`${v('rushingYards')} tonight` };
    case 'recAvg': return { cls:'', text:`${v('receivingYards')} tonight` };
    case 'sack': return v('sacks') ? ext() : live ? { cls:'', text:'no sack yet tonight' } : ended();
  }
  return null;
}
function pxStreaks(g){
  const x = g.px, pre = g.state === 'pre', tonight = pre ? {} : pxTonight(g);
  const body = t => {
    if (x?.playerErrors.has(t.id)) return `<div class="empty">Recent games unavailable.</div>`;
    if (!x?.done) return `<div class="empty">Checking recent games…</div>`;
    const out = pxOutIds(g, t.id), rows = [];
    const seenRow = new Set();
    for (const c of pxCandidates(g, t.id)) for (const s2 of pxStreaksFor(g, c)) {
      const key = c.p.id + '|' + s2.text;
      if (!seenRow.has(key)) { seenRow.add(key); rows.push({ name:c.p.name, pos:c.p.pos, id:String(c.p.id), ...s2 }); }
    }
    // Once the game is on, only players who are playing tonight. Football's box score lists a player only once he has a
    // stat, so during a football game a streak player shows unless he's ruled out; afterward, one with no stat line didn't
    // play. Basketball's and baseball's box scores list everyone dressed or in the lineup.
    const live = g.state === 'in', football = sportOf(g.league)?.key === 'football';
    const playing = id => tonight[id] || (football && live && !out.has(id));
    const shown = pre ? rows : rows.filter(r => playing(r.id));
    if (!shown.length) return `<div class="empty">No notable streaks${pre ? '' : ' among tonight’s players'}.</div>`;
    shown.sort((a, b) => b.hot - a.hot);
    const players = [];
    for (const r of shown) { const have = players.find(p2 => p2.id === r.id && p2.hot === r.hot); have ? have.list.push(r) : players.push({ ...r, list:[r] }); }
    return `<ul class="pvl">${players.map(pl => {
      const lines = pl.list.map(r => {
        const tn = pre ? null : pxStreakTonight(g, t.id, r, tonight[r.id] || (playing(r.id) ? {} : null));
        return `<div class="meta">${esc(r.text)}${pre ? '' : ' coming into tonight'}${tn ? ` <span class="tagx ${tn.cls}">${esc(tn.text)}</span>` : ''}</div>`;
      }).join('');
      return `<li><div class="top"><span class="tagx ${pl.hot ? 'hot' : 'cold'}">${pl.hot ? 'Hot' : 'Cold'}</span><span class="nm">${esc(pl.name)}</span><span class="small">${esc(pl.pos || '')}</span>${pre && out.has(pl.id) ? '<span class="tagx out">Out</span>' : ''}</div>${lines}</li>`;
    }).join('')}</ul>`;
  };
  return `<div class="box"><h3>Streaks${pre ? previewStreakThrough(x?.logs) : ''}</h3>${pxCols(g, body)}</div>`;
}
// Career milestones within about MILESTONE_GAMES games at this season's pace
const MILESTONE_GAMES = 2;
const PX_MS = {
  ball:[['points', 'points', 1000, 'avgPoints'], ['rebounds', 'rebounds', 500, 'avgRebounds'], ['assists', 'assists', 500, 'avgAssists'],
        ['threePointFieldGoalsMade', 'threes', 100, 'avgThreePointFieldGoalsMade'], ['gamesPlayed', 'games', 100, null]],
  fb:[['passingYards', 'passing yards', 5000, 'passingYards'], ['passingTouchdowns', 'TD passes', 25, 'passingTouchdowns'], ['rushingYards', 'rushing yards', 1000, 'rushingYards'],
      ['rushingTouchdowns', 'rushing TDs', 25, 'rushingTouchdowns'], ['receptions', 'receptions', 100, 'receptions'], ['receivingYards', 'receiving yards', 1000, 'receivingYards'],
      ['receivingTouchdowns', 'receiving TDs', 25, 'receivingTouchdowns'], ['sacks', 'sacks', 10, 'sacks'], ['gamesPlayed', 'games', 50, null]],
};
function pxMilestones(g){
  if (!leagueOf(g.league).careerMilestones) return '';
  const x = g.px, out = [];
  if (!x?.playersDone) return '';
  for (const t of pxSides(g)) {
    const injured = pxOutIds(g, t.id), seen = new Set();
    for (const p of pxMilestonePlayers(g, t.id)) {
      if (seen.has(String(p.id)) || injured.has(String(p.id))) continue; // out players won't add to their totals tonight
      seen.add(String(p.id));
      const car = x.career[String(p.id)];
      if (!car) continue;
      const P = g.px.players[t.id] || {};
      // season pace: basketball rows carry per-game averages; football totals are divided by games played
      // a quarterback's "sacks" are sacks he took: sack milestones are defenders' only
      const rowsFor = k => pxBall(g) ? [p] : (k === 'sacks' ? P.defensive || [] : Object.values(P).flat()).filter(r => String(r.id) === String(p.id) && r.vals[k]);
      for (const [k, label, step, rateKey] of PX_MS[pxBall(g) ? 'ball' : 'fb']) {
        const have = Number(car[k] ?? (k === 'rebounds' ? car.totalRebounds : undefined));
        if (!isFinite(have) || have <= 0) continue;
        const next = (Math.floor(have / step) + 1) * step, need = next - have;
        let games;
        if (!rateKey) {
          games = need;
          if (need === 1) { out.push({ t, p, games:0, now:true, text:`This would be his ${ordinal(next)} career game` }); continue; }
        } else {
          const r = rowsFor(rateKey)[0];
          if (!r) continue;
          const rate = pxBall(g) ? pxN(r, rateKey) : pxN(r, rateKey) / Math.max(1, pxN(r, 'gamesPlayed'));
          if (!(rate > 0)) continue; // e.g. a quarterback's negative rushing yards from kneel-downs
          games = Math.ceil(need / rate);
        }
        if (games > MILESTONE_GAMES || games < 0) continue;
        const fmtN = n => n.toLocaleString();
        const one = { threes:'three', 'TD passes':'TD pass', 'rushing TDs':'rushing TD', 'receiving TDs':'receiving TD' }[label] || label.replace(/s$/, '');
        out.push({ t, p, games, text:rateKey ? `${fmtN(need)} ${need === 1 ? one : label} from ${fmtN(next)} career ${label} · about ${games} game${games === 1 ? '' : 's'} at this season's pace` : `${need} games from ${fmtN(next)} career games` });
      }
    }
  }
  if (!out.length) return x.careerDone ? `<div class="box"><h3>Milestones</h3><div class="empty">No career milestones within ${MILESTONE_GAMES} games.</div></div>` : `<div class="box"><h3>Milestones</h3><div class="empty">Checking career totals…</div></div>`;
  out.sort((a, b) => isMine(g.league, b.t.id) - isMine(g.league, a.t.id) || (b.now ? 1 : 0) - (a.now ? 1 : 0) || a.games - b.games);
  return `<div class="box"><h3>Milestones <span class="sub">within about ${MILESTONE_GAMES} games</span></h3><ul class="pvl">${out.map(m =>
    `<li><div class="top">${img(logoOf(m.t.team), 'logo', '')}<span class="nm">${esc(m.p.name)}</span><span class="small">${esc(m.p.pos || '')}</span>${m.now ? '<span class="tagx hot">This game</span>' : ''}</div><div class="meta">${esc(m.text)}</div></li>`).join('')}</ul></div>`;
}
function pxPreview(g){
  return [previewInfo(g), previewMatchup(g), pxOut(g), pxLeaders(g), pxStreaks(g), pxMilestones(g), previewSeries(g)].join('');
}
