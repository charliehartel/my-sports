/* ---------- Home ---------- */
const sbQuery = league => leagueOf(league).espnGroups ? `?groups=${leagueOf(league).espnGroups}` : ''; // college: FBS, not just the top 25
const teamSchedules = new Map(), scoreboards = new Map(), confirmedFinals = new Map();
const SCHEDULE_MS = 5*60e3, STALE_SCORES_MS = 24*H;
const SCOREBOARD_MS = 5000, CONFIRMED_FINALS_MAX = 500;
function leagueScoreboard(league, maxAge = 0){
  return cachedResponse(scoreboards, league, maxAge, () => getEvents(`${API}/${SPORT[league]}/${league}/scoreboard${sbQuery(league)}`));
}
async function readSnapshot(cache, key, load){
  try {
    const value = await load();
    const entry = cache.get(key);
    return { value, at:entry.at, key, restored:entry.restored };
  } catch (error) {
    const entry = cache.get(key);
    if (entry?.at == null || Date.now() - entry.at >= STALE_SCORES_MS) throw error;
    return { value:entry.value, at:entry.at, key, stale:true };
  }
}
function scheduleTeam(t){
  if (!t) return undefined;
  return { id:t.id, abbreviation:t.abbreviation, name:t.name, shortDisplayName:t.shortDisplayName, displayName:t.displayName,
    logo:logoOf(t), color:t.color, recordSummary:t.recordSummary, standingSummary:t.standingSummary };
}
function savedEvent(e){
  const c = e?.competitions?.[0];
  if (!e?.id || !Number.isFinite(Date.parse(e.date)) || !c) return null;
  return { id:e.id, date:e.date, playoff:playoffOf(e), season:e.season && { year:e.season.year, type:e.season.type },
    seasonType:e.seasonType && { name:e.seasonType.name, type:e.seasonType.type }, lastUpdatedAt:e.lastUpdatedAt,
    competitions:[{
      status:c.status || e.status, venue:c.venue && { fullName:c.venue.fullName },
      competitors:(c.competitors || []).map(t => ({ homeAway:t.homeAway, team:scheduleTeam(t.team), score:scoreOf(t.score),
        winner:t.winner, records:[{ type:'total', summary:recOf(t) }] })),
      broadcasts:(c.broadcasts || []).map(b => ({ market:typeof b.market === 'string' ? b.market : b.market?.type,
        names:b.names, media:b.media?.shortName ? { shortName:b.media.shortName } : undefined })),
    }],
  };
}
// Team pages request numeric IDs while Home can use abbreviations for the same schedules.
const scheduleKey = (url, id) => url.replace(/\/teams\/[^/]+\/schedule/, `/teams/${id}/schedule`);
function restoreSchedule(key){
  let entry = teamSchedules.get(key);
  if (!entry) { entry = {}; teamSchedules.set(key, entry); }
  if (entry.at != null) return Promise.resolve(entry);
  return entry.restoring ||= readSportsCache('schedules', key).then(saved => {
    if (saved?.v === SPORTS_CACHE_SHAPE && saved.at > Date.now() - STALE_SCORES_MS && Array.isArray(saved.value?.events) && entry.at == null) {
      Object.assign(entry, { at:saved.at, value:saved.value, restored:true });
    }
    return entry;
  });
}
async function teamSchedule(url, id, maxAge = SCHEDULE_MS){
  const key = scheduleKey(url, id), restoring = restoreSchedule(key), entry = teamSchedules.get(key);
  // A saved copy can stand in for ESPN only when one that recent is acceptable. A forced refresh asks ESPN right away and
  // needs the saved copy only as the fallback if ESPN fails.
  if (maxAge > 0) await restoring;
  return readSnapshot(teamSchedules, key, () => cachedResponse(teamSchedules, key, maxAge, async () => {
    const data = await getEvents(url);
    entry.restored = false;
    try {
      const value = { team:scheduleTeam(data.team), season:data.season && { year:data.season.year },
        requestedSeason:data.requestedSeason && { year:data.requestedSeason.year }, events:data.events.map(savedEvent).filter(Boolean) };
      saveSportsCache('schedules', { key, v:SPORTS_CACHE_SHAPE, at:Date.now(), value }, (old, row) => old?.v === row.v && old.at > row.at ? null : row);
    } catch {} // A response can still be used this session if it cannot be saved.
    return data;
  }).catch(async error => { await restoring; throw error; })); // let readSnapshot fall back to the saved copy
}
async function savedSchedules(urls, id){
  return Promise.all(urls.map(async url => {
    const key = scheduleKey(url, id), entry = await restoreSchedule(key);
    if (entry.at != null && Date.now() - entry.at < STALE_SCORES_MS) return { key, at:entry.at, value:entry.value, stale:true };
    return null;
  }));
}
const scoreboardSnapshot = (league, maxAge) => readSnapshot(scoreboards, league, () => leagueScoreboard(league, maxAge));
const gameKey = (league, id) => `${league}:${id}`;
const isConfirmedFinal = (st, home, away) => st?.state === 'post' && st.completed === true &&
  !/cancel|postpon|abandon|suspend/i.test(st.name || st.description || '') &&
  num(scoreOf(home?.score)) != null && num(scoreOf(away?.score)) != null;
function newerFinal(current, next){
  if (Number.isFinite(current.providerAt) && Number.isFinite(next.providerAt) && current.providerAt !== next.providerAt) {
    return next.providerAt > current.providerAt;
  }
  return next.fetchedAt > current.fetchedAt;
}
function addFinalSource(entry, source, next){
  const previous = entry.sources.get(source);
  if (previous) {
    if (!newerFinal(previous, next)) return false;
    // A provider may keep serving the same final after a different source reports a correction.
    if (previous.home.score === next.home.score && previous.away.score === next.away.score &&
        previous.home.winner === next.home.winner && previous.away.winner === next.away.winner &&
        previous.status.shortDetail === next.status.shortDetail &&
        !(Number.isFinite(next.providerAt) && next.providerAt !== previous.providerAt)) return false;
  }
  entry.sources.set(source, next);
  if (!entry.result || newerFinal(entry.result, next)) entry.result = next;
  return true;
}
function mergeSavedFinal(old, row){
  if (!old || old.v !== row.v) return row;
  // Another tab may have observed a final correction or a source whose unchanged score is still behind it.
  for (const [source, result] of row.sources) addFinalSource(old, source, result);
  old.at = Math.max(old.at, row.at);
  old.event ||= row.event;
  return old;
}
let finalsRestored;
function restoreFinals(){
  return finalsRestored ||= readSportsCache('finals').then(rows => {
    const expiry = Date.now() - sportsCacheLimits.finals.age;
    for (const row of (rows || []).filter(row => row.v === SPORTS_CACHE_SHAPE && row.at >= expiry && row.sources instanceof Map && row.result)
      .sort((a, b) => a.at - b.at).slice(-CONFIRMED_FINALS_MAX)) {
      confirmedFinals.set(row.key, row);
    }
  });
}
function recordFinal(league, id, status, home, away, source, fetchedAt, providerAt, event){
  if (!isConfirmedFinal(status, home, away)) return;
  const key = gameKey(league, id);
  let entry = confirmedFinals.get(key);
  if (!entry) {
    entry = { sources:new Map(), result:null }; confirmedFinals.set(key, entry);
    if (confirmedFinals.size > CONFIRMED_FINALS_MAX) confirmedFinals.delete(confirmedFinals.keys().next().value);
  }
  const next = { status, home:{ score:scoreOf(home.score), winner:!!home.winner }, away:{ score:scoreOf(away.score), winner:!!away.winner }, fetchedAt, providerAt };
  if (addFinalSource(entry, source, next) && Date.parse(event?.date) >= Date.now() - sportsCacheLimits.finals.age) {
    const playoff = entry.event?.playoff;
    entry.event = savedEvent(event);
    if (entry.event) entry.event.playoff = mergePlayoffs(playoff, entry.event.playoff);
    saveSportsCache('finals', { ...entry, key, v:SPORTS_CACHE_SHAPE, at:fetchedAt }, mergeSavedFinal);
  }
}
function applyFinal(g){
  const entry = confirmedFinals.get(gameKey(g.league, g.id)), final = entry?.result;
  if (!final) return g;
  const playoff = g.state === 'post' ? mergePlayoffs(entry.event?.playoff, g.playoff) : mergePlayoffs(g.playoff, entry.event?.playoff);
  return { ...g, state:'post', completed:true, officialFinal:true, detail:final.status.shortDetail || final.status.detail || 'Final',
    playoff, postseason:!!playoff, home:{ ...g.home, ...final.home }, away:{ ...g.away, ...final.away } };
}
function observeGame(e, t, snapshot, postseason = false){
  const g = norm(e, t, postseason);
  rememberPlayoff(t.league, e.id, g.playoff);
  recordFinal(t.league, g.id, (e.competitions?.[0]?.status || e.status)?.type,
    g.home, g.away, snapshot.key, snapshot.at, Date.parse(e.lastUpdatedAt), g.playoff ? { ...e, playoff:g.playoff } : e);
  return { ...g, fetchedAt:snapshot.at, staleAt:snapshot.stale || (snapshot.restored && g.state === 'in') ? snapshot.at : null };
}
function preferGame(current, next){
  if (!current) return next;
  const useNext = current.completed && next.completed ? next.fetchedAt >= current.fetchedAt
    : next.staleAt == null || (current.staleAt != null && next.fetchedAt >= current.fetchedAt);
  const [game, other] = useNext ? [next, current] : [current, next];
  return other.playoff ? { ...game, playoff:mergePlayoffs(other.playoff, game.playoff), postseason:true } : game;
}
// Keep one card for games involving two tracked teams, under both team filters.
function mergeGames(lists){
  const byId = new Map();
  for (const g of lists.flat()) {
    const id = gameKey(g.league, g.id);
    const had = byId.get(id);
    if (!had) {
      byId.set(id, { ...g, keys:[g.team.key] });
      continue;
    }
    if (!had.keys.includes(g.team.key)) had.keys.push(g.team.key);
    const preferred = preferGame(had, g);
    if (preferred !== had) byId.set(id, { ...preferred, team:had.team, keys:had.keys });
  }
  return [...byId.values()].map(applyFinal);
}
function addSavedFinals(events, t, season){
  const cutoff = Date.now() - 39*H;
  for (const [key, entry] of confirmedFinals) {
    const e = entry.event;
    if (!e || !key.startsWith(t.league + ':') || events.has(String(e.id)) || Date.parse(e.date) < cutoff) continue;
    if (season && Number(e.season?.year) !== Number(season)) continue;
    if (!e.competitions[0].competitors.some(c => String(c.team?.id) === t.id)) continue;
    events.set(String(e.id), { ...norm(e, t), fetchedAt:entry.result.fetchedAt });
  }
}
const homeScheduleUrls = t => scheduleUrls(t.league, `${API}/${t.sport}/${t.league}/teams/${teamPathId(t)}`);
function homeTeamGames(t, schedules, board){
  const events = new Map();
  const add = (e, snap, postseason) => {
    const id = String(e.id);
    events.set(id, preferGame(events.get(id), observeGame(e, t, snap, postseason)));
  };
  schedules.forEach((snap, index) => { for (const e of snap?.value.events || []) add(e, snap, index === 1); });
  for (const e of board?.value.events || []) {
    const mine = (e.competitions?.[0]?.competitors || []).some(x =>
      String(x.team?.id) === t.id || (x.team?.abbreviation || '').toLowerCase() === t.abbr);
    if (mine) add(e, board);
  }
  addSavedFinals(events, t);
  return [...events.values()];
}
async function loadTeam(t, boardRequest, refreshSchedules){
  const res = await Promise.allSettled([
    ...homeScheduleUrls(t).map(url => teamSchedule(url, t.id, refreshSchedules ? 0 : SCHEDULE_MS)),
    boardRequest,
  ]);
  await restoreFinals();
  const got = res.map(r => r.status === 'fulfilled' ? r.value : null);
  const stale = got.filter(s => s?.stale).map(s => s.at);
  const board = got.pop(), games = homeTeamGames(t, got, board);
  // An empty saved schedule gives the app nothing to show when ESPN is unreachable.
  if (!board && !games.length && !got.some(s => s && !s.stale && !s.restored)) throw new Error(`Couldn't load the ${t.label} schedule`);
  return { games, stale, partial:stale.length > 0 || res.some(r => r.status === 'rejected') };
}

const HOME_LIVE_MS = 30e3, HOME_IDLE_MS = 5*60e3, HOME_NEAR_MS = 30*60e3;
// Coming back to Home (from a game page, or the phone waking): a league with a live or starting game refreshes if its
// scores are older than this, instead of waiting up to 30 seconds behind the score just seen elsewhere
const HOME_RETURN_MS = 10e3;
const homeLeagues = new Map();
for (const team of TEAMS) {
  if (!homeLeagues.has(team.league)) homeLeagues.set(team.league, { teams:[], result:null, pending:false });
  homeLeagues.get(team.league).teams.push(team);
}
let homeActive, homeFrame = null;
const FILTER_KEY = VIEW_KEY === 'cleveland' ? 'teamFilter' : `teamFilter:${VIEW_KEY}`; // each view remembers its own team filter
function showHome(force = false){
  homeActive = beginPageLoad();
  document.title = `${APP_NAME} · ${VIEW.name}`;
  if (document.hidden) return;
  renderHome();
  const now = Date.now();
  for (const { result } of homeLeagues.values()) {
    // A request that finished off Home may have saved scores without filling in card details.
    if (!force && result && homePollAt(result) > now) fillHomeCardDetails(result.games);
  }
  pollHome(force, true);
}
function homeGameBusy(g, now){
  const until = g.date - now;
  return g.state === 'in' || (g.state === 'pre' && until <= HOME_NEAR_MS && until > -3*H);
}
function homePollAt(result){
  if (!result) return 0;
  const { at, games } = result;
  let next = at + HOME_IDLE_MS;
  for (const g of games) {
    if (homeGameBusy(g, at)) return at + HOME_LIVE_MS;
    if (g.state === 'pre' && g.date - at > HOME_NEAR_MS) next = Math.min(next, +g.date - HOME_NEAR_MS);
  }
  return next;
}
function scheduleHomePoll(){
  if (!homeActive?.() || document.hidden) return;
  const next = Math.min(...[...homeLeagues.values()].filter(l => !l.pending).map(l => homePollAt(l.result)));
  clearTimeout(timer);
  if (next < Infinity) schedule(pollHome, Math.max(0, next - Date.now()));
}
function pollHome(force = false, returning = false){
  if (!homeActive?.() || document.hidden) return;
  const now = Date.now();
  for (const [league, entry] of homeLeagues) {
    if (entry.pending) continue;
    const { result } = entry;
    const due = force || homePollAt(result) <= now ||
      (returning && result && now - result.at >= HOME_RETURN_MS && result.games.some(g => homeGameBusy(g, now)));
    if (due) refreshHomeLeague(league, entry, force);
  }
  scheduleHomePoll();
}
function redrawHome(){
  if (!homeActive?.() || document.hidden || homeFrame != null) return;
  homeFrame = requestAnimationFrame(() => {
    homeFrame = null;
    if (homeActive?.() && !document.hidden) renderHome();
  });
}
async function refreshHomeLeague(league, entry, force){
  entry.pending = true;
  let games;
  try {
    const board = scoreboardSnapshot(league, force ? 0 : SCOREBOARD_MS);
    const responses = Promise.allSettled(entry.teams.map(t => loadTeam(t, board, force)));
    if (!entry.result) {
      const [schedules] = await Promise.all([Promise.all(entry.teams.map(t => savedSchedules(homeScheduleUrls(t), t.id))), restoreFinals()]);
      const saved = mergeGames(entry.teams.map((t, i) => homeTeamGames(t, schedules[i], null)));
      if (saved.length) {
        const ages = saved.map(g => g.fetchedAt);
        entry.result = { games:saved, errors:[], at:Math.max(...ages), stale:[], partial:false, checking:true };
        redrawHome();
      }
    }
    const res = await responses;
    const teams = res.flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
    games = mergeGames(teams.map(t => t.games));
    const errors = res.flatMap(r => r.status === 'rejected' ? [r.reason.message] : []);
    entry.result = { games, errors, at:Date.now(), stale:teams.flatMap(t => t.stale), partial:teams.some(t => t.partial) };
  } catch (e) {
    // Anything unexpected still settles the league, so it keeps polling instead of staying pending for good
    console.warn(`Home ${league} refresh failed: ${e.message}`);
    const previous = entry.result;
    games = (previous?.games || []).map(g => ({ ...g, staleAt:g.staleAt ?? g.fetchedAt }));
    const lastGoodAt = Math.min(...(previous?.stale || []), ...games.map(g => g.staleAt));
    entry.result = { games, errors:previous?.errors || [], at:Date.now(), stale:Number.isFinite(lastGoodAt) ? [lastGoodAt] : [], partial:true };
  } finally {
    entry.pending = false;
  }
  scheduleHomePoll();
  if (!homeActive?.() || document.hidden) return;
  redrawHome();
  fillHomeCardDetails(games);
}
function fillHomeCardDetails(games){
  fillCardStandings(games).then(changed => { if (changed) redrawHome(); });
  refineHomeBay(games);
  fillPlayoffDetails(Object.values(buckets(games, 'all')).flat(), redrawHome);
}
async function refineHomeBay(games){
  const now = Date.now();
  const nearby = games.filter(g => g.date - now < 8*24*H && g.date - now > -2*24*H && g.bay?.regional);
  if (nearby.length && await refineBay(nearby)) redrawHome();
}
function buckets(games, filter){
  const now = new Date(), t = now.getTime();
  const gs = games.filter(g => filter === 'all' || (g.keys || [g.team.key]).includes(filter));
  const live = gs.filter(g => g.state === 'in').sort((a,b) => a.date-b.date);
  const today = gs.filter(g => g.state !== 'in' && sameDay(g.date, now)).sort((a,b) => a.date-b.date);
  const recent = gs.filter(g => g.state === 'post' && !sameDay(g.date, now) && g.date.getTime() + 3*H >= t - 36*H && g.date.getTime() <= t)
                   .sort((a,b) => b.date-a.date);
  const upcoming = gs.filter(g => g.state === 'pre' && !sameDay(g.date, now) && g.date > now && g.date - now <= 7*24*H).sort((a,b) => a.date-b.date);
  return { live, today, recent, upcoming };
}
/* ---------- Standings on game cards ---------- */
// Game cards use the latest division rank and show streaks through the result on final cards.
const STANDINGS_MS = 30*60e3;
const cardStandings = new Map(), cardSoccerForm = new Map();
const leagueStandings = new Map();
function getStandings(league, season, maxAge = STANDINGS_MS){
  const query = season ? `&season=${encodeURIComponent(season)}` : '';
  const url = `https://site.api.espn.com/apis/v2/sports/${SPORT[league]}/${league}/standings?level=3${query}`;
  return readSnapshot(leagueStandings, url, () => cachedResponse(leagueStandings, url, maxAge, async () => {
    const d = await getJSON(url);
    if (!Array.isArray(d?.children)) throw new Error('Standings unavailable');
    if (season && d.season?.year && Number(d.season.year) !== Number(season)) throw new Error('Wrong season for standings');
    return d;
  }));
}
const cardStandingsKey = g => g.season ? `${g.league}:${g.season}` : g.league;
const cardHasStandings = g => !!leagueOf(g.league).typeOneIsRegular || g.seasonType == null || [2, 3].includes(Number(g.seasonType));
const soccerFormSeason = g => g.season || g.date.getFullYear();
const soccerFormKey = (g, id) => `${soccerFormSeason(g)}:${id}`;
// Conference and division names, shortened: "Atlantic Coast Conference" → "ACC", "Pacific Division" → "Pacific"
const CONF_SHORT = { 'Atlantic Coast':'ACC', Southeastern:'SEC', 'Mid-American':'MAC', 'Mountain West':'MW', 'American Athletic':'American', 'Conference USA':'C-USA', 'FBS Independents':'Ind.', Metropolitan:'Metro' };
const shortGroup = n => { const x = groupLabel(n); return CONF_SHORT[x] || x; };
const groupLabel = n => String(n || '').replace(/^American League\b/, 'AL').replace(/^National League\b/, 'NL')
  .replace(/\s+(Division|Conference|Regular Season)$/i, ''); // the NWSL's one table is "NWSL Regular Season"
// ESPN streaks: W3, L1, T2 (NFL ties), OT2 / OTL2 (NHL overtime losses)
function streakMatch(v){
  const match = String(v || '').trim().toUpperCase().match(/^(W|L|T|D|OTL|OT)(\d+)$/);
  return match && +match[2] > 0 ? match : null;
}
function streakText(v){
  const m = streakMatch(v);
  if (!m) return '';
  const n = +m[2], ot = m[1].startsWith('OT');
  const verb = { W:'Won', L:'Lost', T:'Tied', D:'Drew' }[m[1]] || 'Lost';
  return (n === 1 ? `${verb} last game` : `${verb} ${n} straight`) + (ot ? ' in OT' : '');
}
function standingsLeaves(d){
  const leaves = [];
  const walk = n => { const kids = (n.children || []).filter(c => c.standings?.entries?.length || c.children?.length);
    if (n.standings?.entries?.length && !kids.length) leaves.push(n); kids.forEach(walk); };
  walk(d || {});
  return leaves;
}
function standingsByTeam(league, d){
  const out = new Map();
  for (const gr of standingsLeaves(d)) {
    const group = /independent/i.test(gr.name || '') ? '' : shortGroup(gr.name);
    const rows = standRows(gr.standings.entries);
    const L = leagueOf(league);
    if (L.order !== 'espn') rows.sort(rankOrder(league)); // ESPN lists divisions in no set order; college keeps ESPN's
    rows.forEach((r, i) => {
      if (!r.gp && !r.w && !r.l) return; // season hasn't started: no rank or record worth showing
      const otl = r.st.otLosses?.value ?? 0;
      const record = L.overallRecord ? (r.st.overall?.summary || `${r.w}-${r.l}`)
        : L.otWins ? overviewRecord(league, r)
        : L.otPoint ? `${r.w}-${r.l}-${otl}, ${r.st.points?.value ?? (L.winPoints * r.w + otl)} PTS`
        : L.draws ? `${r.w}-${r.l}-${r.t}, ${r.st.points?.value ?? (L.winPoints * r.w + r.t)} PTS` : r.t ? `${r.w}-${r.l}-${r.t}` : `${r.w}-${r.l}`;
      const streakCode = r.st.streak?.displayValue || '';
      out.set(r.id, { record, rank:group ? `${ordinal(i + 1)} in ${group}` : '', streak:streakText(streakCode), streakCode, gp:r.gp });
    });
  }
  return out;
}
async function loadCardStandings(g, maxAge = STANDINGS_MS){
  const { league, season } = g;
  const key = cardStandingsKey(g);
  const snapshot = await getStandings(league, season, maxAge), { value, at } = snapshot;
  const current = cardStandings.get(key);
  if (current?.data !== value || current.snapshot?.stale !== snapshot.stale) {
    cardStandings.set(key, { data:value, at, snapshot, value:standingsByTeam(league, value) });
  }
}
function soccerScheduleForm(events, id){
  const results = [], seen = new Set();
  for (const event of events) {
    const comp = event.competitions?.[0], status = (comp?.status || event.status)?.type;
    if (!status?.completed || /cancel|abandon|postpon/i.test(status.name || '')) continue;
    const time = Date.parse(event.date);
    const gameId = event.id == null ? null : String(event.id);
    if (!Number.isFinite(time) || (gameId && seen.has(gameId))) continue;
    const teams = comp?.competitors || [];
    const mine = teams.find(t => String(t.team?.id) === id), other = teams.find(t => t !== mine);
    const a = num(scoreOf(mine?.score)), b = num(scoreOf(other?.score));
    if (a == null || b == null) continue;
    const result = mine.winner ? 'W' : other.winner ? 'L' : a === b ? 'D' : a > b ? 'W' : 'L';
    if (gameId) seen.add(gameId);
    results.push({ id:gameId, result, time });
  }
  results.sort((a, b) => a.time - b.time);
  const byGame = new Map();
  let previous = '', count = 0, latest = '';
  for (const { id, result } of results) {
    count = result === previous ? count + 1 : 1;
    previous = result;
    latest = streakText(result + count);
    if (id) byGame.set(id, { result, streak:latest });
  }
  return { latest, byGame };
}
// MLS and NWSL standings don't include streaks. Use a team's schedule, sharing the tracked team's existing request when possible.
function loadSoccerCardForm(g, id){
  const season = soccerFormSeason(g);
  return cachedResponse(cardSoccerForm, soccerFormKey(g, id), STANDINGS_MS, async () => {
    const url = `${API}/soccer/${g.league}/teams/${encodeURIComponent(id)}/schedule`;
    const cached = teamSchedules.get(url), data = cached?.value;
    const d = Number(data?.season?.year) === Number(season) && Date.now() - cached.at < STANDINGS_MS
      ? data : (await teamSchedule(`${url}?season=${encodeURIComponent(season)}`, id)).value;
    return soccerScheduleForm(d.events.filter(e => !e.season?.year || Number(e.season.year) === Number(season)), id);
  });
}
// Games in a scoreboard record ("1-1-0", "14-18-3", "10-5"), or null
// Games in a scoreboard record: "14-18-3" → 35. ESPN's hockey records also carry points ("18-18-3, 39 PTS"), which don't count.
const recordGames = rec => {
  const m = String(rec || '').trim().match(/^(\d+(?:-\d+)+)(?:\s*[,·]\s*\d+\s*PTS)?$/i);
  return m ? m[1].split('-').reduce((n, x) => n + Number(x), 0) : null;
};
const CARD_STANDINGS_LAG_MS = 60e3, CARD_GAME_LENGTH_MS = 3 * 3600e3;
// Standings behind a finished game: the scoreboard's record already counts it and the standings don't yet (ESPN
// updates standings after the final, sometimes much later). Without a record, standings fetched before the game
// could have ended count as behind.
function cardStandingsBehind(g){
  if (g.state !== 'post') return false;
  const entry = cardStandings.get(cardStandingsKey(g));
  if (!entry) return false;
  return [g.away, g.home].some(s => {
    const games = recordGames(s?.record), row = s?.id ? entry.value?.get(String(s.id)) : null;
    if (games != null && row?.gp != null) return games > row.gp;
    return entry.at != null && entry.at < +g.date + CARD_GAME_LENGTH_MS && Date.now() - +g.date < 12 * 3600e3;
  });
}
// Only request information for today's, recent and upcoming cards, even if the only game is already final.
// Standings behind a finished game are checked again every minute until they count it.
async function fillCardStandings(games, { active = homeActive, redraw = redrawHome, includeSoccerForm = true } = {}){
  const cards = Object.values(buckets(games, 'all')).flat().filter(cardHasStandings);
  const standings = new Map(cards.map(g => [cardStandingsKey(g), g]));
  const behind = new Set(cards.filter(cardStandingsBehind).map(cardStandingsKey));
  const forms = new Map();
  for (const g of cards.filter(g => includeSoccerForm && sportOrDefaults(g.league).cardForm)) for (const s of [g.away, g.home]) {
    if (s.id) forms.set(soccerFormKey(g, s.id), [g, String(s.id)]);
  }
  let changed = false;
  const refresh = async (cache, key, load) => {
    const before = cache.get(key)?.value;
    await load();
    if (cache.get(key)?.value !== before) changed = true;
  };
  await Promise.allSettled([
    ...[...standings].map(([key, g]) => refresh(cardStandings, key, () => loadCardStandings(g, behind.has(key) ? CARD_STANDINGS_LAG_MS : STANDINGS_MS))),
    ...[...forms].map(([key, [g, id]]) => refresh(cardSoccerForm, key, () => loadSoccerCardForm(g, id))),
  ]);
  if (!active?.() || document.hidden) return changed;
  loadCardTiebreaks(cards).then(settled => { if (settled && active() && !document.hidden) redraw(); });
  // One timer per standings table. A response from a page we left mustn't replace the active page's retry.
  for (const key of standings.keys()) {
    clearTimeout(cardStandingsTimers.get(key));
    cardStandingsTimers.delete(key);
    const mine = cards.filter(g => cardStandingsKey(g) === key);
    if (mine.some(cardStandingsBehind)) cardStandingsTimers.set(key, setTimeout(() => {
      cardStandingsTimers.delete(key);
      if (active() && !document.hidden) fillCardStandings(mine, { active, redraw, includeSoccerForm }).then(again => {
        if (again && active()) redraw();
      });
    }, CARD_STANDINGS_LAG_MS));
  }
  return changed;
}
const cardStandingsTimers = new Map();
// A scoreboard record as the cards show standings: NHL "18-13-1" → "18-13-1, 37 PTS"; soccer's W-D-L "10-4-1" →
// "10-1-4, 34 PTS" (wins, losses, draws, like the standings)
function scoreboardPointsRecord(league, rec){
  const parts = String(rec || '').trim().split('-');
  if (parts.length !== 3 || parts.some(x => !/^\d+$/.test(x))) return '';
  const [a, b, c] = parts.map(Number), L = leagueOf(league);
  if (L.otPoint && !L.otWins) return `${a}-${b}-${c}, ${L.winPoints * a + c} PTS`;
  if (L.draws) return `${a}-${c}-${b}, ${L.winPoints * a + b} PTS`;
  return '';
}
function finalCardResult(g, s){
  if (g.completed === false) return '';
  const other = s === g.away ? g.home : g.away;
  const a = num(s.score), b = num(other?.score);
  if (a == null || b == null) return '';
  if (s.winner !== other.winner) {
    if (s.winner) return 'W';
    if (other.winner) return 'L';
  }
  if (a !== b) return a > b ? 'W' : 'L';
  const L = leagueOf(g.league);
  return L.draws ? 'D' : L.ties ? 'T' : '';
}
function cardStreak(g, s, row){
  const form = sportOrDefaults(g.league).cardForm && s.id ? cardSoccerForm.get(soccerFormKey(g, s.id))?.value : null;
  if (g.state !== 'post') return row?.streak || form?.latest;
  const result = finalCardResult(g, s);
  if (!result) return '';
  const match = form?.byGame.get(String(g.id));
  if (match?.result === result) return match.streak;
  // Regular-season standings cannot establish a streak through a playoff result.
  if (!cardHasStandings(g) || g.postseason || Number(g.seasonType) === 3) return '';
  const games = recordGames(s.record), prior = streakMatch(row?.streakCode);
  if (games == null || row?.gp == null || !prior) return '';
  const [, type, count] = prior;
  const outcome = type.startsWith('OT') ? 'L' : type;
  const missing = games - row.gp;
  // Only roll forward when this is the single result the standings haven't counted.
  if (missing === 1) return streakText(result + (result === outcome ? +count + 1 : 1));
  return missing === 0 && result === outcome ? row.streak : '';
}
function teamRow(s, g){
  const showScore = g.state !== 'pre' && s.score != null;
  const cls = g.state === 'post' && showScore ? (s.winner ? 'win' : 'lose') : '';
  const L = leagueOf(g.league), formCards = !!sportOrDefaults(g.league).cardForm;
  const sd = cardHasStandings(g) && s.id ? cardStandings.get(cardStandingsKey(g))?.value?.get(String(s.id)) : null;
  const streak = cardStreak(g, s, sd);
  // A local team on a winning run of 3 or more gets a flame
  const hot = !formCards && isMine(g.league, s.id) && /^(?:W|Won )(\d+)( straight)?$/.exec(streak || '')?.[1] >= 3;
  const sub = [sd?.rank, hot ? `🔥 ${streak}` : streak].filter(Boolean).join(' · ');
  // Points leagues show the standings record (with points). Once the standings count a finished game they're used for it
  // too; until then, the scoreboard's record (which already counts it) with points worked out the same way.
  const points = !!L.winPoints && !L.otWins;
  const record = (L.otWins || points && (g.state !== 'post' || !cardStandingsBehind(g)) ? sd?.record : '')
    || (points && g.state === 'post' ? scoreboardPointsRecord(g.league, s.record) : '') || s.record || sd?.record || '';
  const subtitle = g.state === 'post' ? 'Latest division rank and streak through this game' : 'Latest standings and streak for this season';
  return `<div class="trow ${cls}">${teamLink(g.team.league, { id:s.id, displayName:s.name, abbreviation:s.abbr }, img(s.logo, '', s.abbr), true)}<span class="nm">${esc(s.short || s.name)}<span class="rec">${esc(record)}</span>${sub ? `<span class="tsub" title="${subtitle}">${esc(sub)}</span>` : ''}</span>${showScore ? `<span class="sc">${esc(s.score)}</span>` : ''}</div>`;
}
// A finished home-card game that one of my teams won (only with Local bias on)
const localWin = g => g.state === 'post' && [g.home, g.away].some(s => s?.winner && isMine(g.league, s.id));
function card(g){
  let status;
  if (g.state === 'in' && g.staleAt != null) status = `<span class="status-stale" title="Last usable score from ESPN">${esc(g.detail || 'Live')} · score as of ${esc(fmtTime(new Date(g.staleAt)))}</span>`;
  else if (g.state === 'in') status = `<span class="status-live">${esc(g.detail || 'Live')}</span>`;
  else if (g.state === 'post') status = `<span>${esc(g.detail || 'Final')} · ${esc(fmtDay(g.date))}</span>`;
  else status = `<span>${esc(sameDay(g.date, new Date()) ? 'Today' : fmtDay(g.date))} · ${esc(fmtTime(g.date))}</span>`;
  const foot = [g.broadcast, g.venue].filter(Boolean).join(' · ');
  const won = localWin(g);
  return `<a class="card${won ? ' localwin' : ''}" style="--tc:${g.team.color}" href="#/g/${g.team.league}/${esc(g.id)}">
    <div class="meta"><span class="lg">${esc(leagueLabel(g.team.league))}${won ? '<span class="wbadge">WIN</span>' : ''}</span>${status}</div>
    ${teamRow(g.away, g)}${teamRow(g.home, g)}
    ${playoffLabel(g)}
    ${homeRootingPill(g)}
    ${foot ? `<div class="foot">${esc(foot)}</div>` : ''}
    ${bayPill(g.bay)}</a>`;
}
function section(title, list, emptyMsg){
  return `<h2 class="sec">${esc(title)} <span class="count">${list.length || ''}</span></h2>` +
    (list.length ? `<div class="grid">${list.map(card).join('')}</div>` : `<div class="empty">${esc(emptyMsg)}</div>`);
}
// ESPN logo for one of my teams; college logos are filed by team id, pro logos by abbreviation
// (soccer has no dark logos)
const logoSrc = (t, dark, dir = leagueOf(t.league).logoDir) => dir
  ? `https://a.espncdn.com/i/teamlogos/${dir}/${dark && dir !== 'soccer' ? '500-dark' : '500'}/${t.id}.png`
  : `https://a.espncdn.com/i/teamlogos/${t.league}/${dark ? '500-dark' : '500'}/${teamPathId(t)}.png`;
function homeTeamFilter(){
  const saved = store.get(FILTER_KEY, 'all');
  return TEAMS.some(t => t.key === saved) ? saved : 'all';
}
function renderHome(){
  const filter = homeTeamFilter();
  const results = [...homeLeagues.values()].flatMap(l => l.result ? [l.result] : []);
  const waiting = results.length < homeLeagues.size;
  const errors = results.flatMap(r => r.errors);
  const staleAt = Math.min(...results.flatMap(r => r.stale));
  const partial = results.some(r => r.partial);
  const b = buckets(results.flatMap(r => r.games).map(applyFinal), filter);
  $('#updated').textContent = partial || errors.length ? 'ESPN updates delayed'
    : results.some(r => r.checking) ? 'Checking ESPN…'
    : results.length ? `Updated ${fmtTime(new Date(Math.max(...results.map(r => r.at))))}` : '';
  const chips = [{key:'all', label:'All teams'}, ...TEAMS].map(t =>
    `<button class="chip" data-filter="${t.key}" aria-pressed="${filter===t.key}">${t.color ? `<span class="sw" style="background:${t.color}"></span>` : ''}${esc(t.label)}</button>`).join('');
  const quick = `<nav class="quick" aria-label="Team pages">${TEAMS.map(t => `<a class="qteam" style="--tc:${t.color}" href="#/t/${t.league}/${t.id}">
      <picture><source media="(prefers-color-scheme: dark)" srcset="${logoSrc(t, true)}"><img src="${logoSrc(t, false)}" alt="" width="44" height="44"></picture>
      <span class="qname">${esc(t.label)}</span><span class="qlg">${esc(leagueLabel(t.league))}</span></a>`).join('')}</nav>`;
  $('#app').innerHTML = `${quick}<div class="chips">${chips}</div>
    ${errors.length === TEAMS.length
      ? `<div class="err">Can't reach ESPN for scores. If you're offline, this will retry by itself. If you opened this file in a preview window (Files, Mail or a chat app), those usually block internet access, so open it in a web browser instead.</div>`
      : errors.map(e => `<div class="err">${esc(e)}. Retrying automatically.</div>`).join('')}
    ${staleAt < Infinity
      ? `<div class="note">ESPN updates delayed. Some scores or schedules were last fetched ${esc(timeAgo(new Date(staleAt).toISOString()))}.</div>`
      : partial ? '<div class="note">Some ESPN scores or schedules are temporarily unavailable.</div>' : ''}
    ${b.live.length ? section('Live now', b.live, '') : ''}
    ${!b.today.length && !b.recent.length && !b.live.length
      ? waiting ? '' : '<h2 class="sec">Today</h2><div class="empty slim">No games today or in the last 36 hours.</div>'
      // with a game live, an empty Today would read as "no games today": leave it out
      : (b.today.length || !b.live.length ? section('Today', b.today, 'No games today.') : '')
        + section('Last 36 hours', b.recent, 'No games finished in the last 36 hours.')}
    ${b.upcoming.length || !waiting ? section('Next 7 days', b.upcoming, 'Nothing scheduled in the next 7 days.') : ''}
    ${waiting ? '<div class="loading">Loading scores and schedules…</div>' : ''}
    ${VIEW.news ? `<div id="home-news">${newsBlock({ team:filter === 'all' ? null : filter, limit:homeNewsLimit, home:true })}</div>` : ''}`;
  if (VIEW.news) loadNews();
  wireNews('home', renderHome);
  $('#app').querySelectorAll('[data-filter]').forEach(el => el.onclick = () => { store.set(FILTER_KEY, el.dataset.filter); renderHome(); });
}
