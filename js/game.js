/* ---------- Game view ---------- */
/* The game page's state (`page` while it's on screen, see core.js). Loaders are given the game and its context, and fill
   the game in. Renderers get the context alone: gameCtx(game), built fresh for each draw. So a renderer never sees
   another game's data, and tests can draw a game without a page. */
const newGame = (league, id) => ({ league, id, tab:null, s:null, sit:null, open:new Set(), period:'all', shotTeam:'all', soccerShow:'key',
  seen:null, fresh:new Set(), fetchedAt:null, espnAt:null, failures:0, nx:null, px:null });
// What's selected on the page: the tab, the period and shot chart team, opened drives and at-bats, plays new since the
// last refresh, soccer's key events or all. Defaults for a context without a page.
const NO_UI = { tab:null, period:'all', shotTeam:'all', soccerShow:'key', open:new Set(), fresh:new Set() };
const gameUi = g => g.ui || NO_UI;

const LIVE_MS = 5000, SITUATION_KEEP_MS = 30e3;
const LONG_BREAK_POLL_MS = 15e3, BREAK_RESUME_WINDOW_MS = 60e3;
// The scoreboard often trails the summary by a refresh after each play: say the situation is delayed only once that lasts
const SITUATION_DELAY_NOTE_MS = 10e3;
function setSitDelayed(game, delayed){
  if (delayed && !game.sitDelayed) game.sitDelayedSince = Date.now();
  game.sitDelayed = !!delayed;
}
const pendingSummaries = new Map(), recentMatchupSeries = new Map();
function gameSummary(league, id){
  const url = `${API}/${SPORT[league]}/${league}/summary?event=${encodeURIComponent(id)}`;
  if (!pendingSummaries.has(url)) pendingSummaries.set(url, getJSON(url).finally(() => pendingSummaries.delete(url)));
  return pendingSummaries.get(url);
}
const playoffDetails = new Map(), playoffRoundBoards = new Map();
function rememberPlayoff(league, id, playoff){
  if (!playoff || !id) return;
  const key = gameKey(league, id);
  let entry = playoffDetails.get(key);
  if (!entry) { entry = {}; playoffDetails.set(key, entry); }
  entry.value = mergePlayoffs(entry.value, playoff);
}
async function fillPlayoffDetails(games, redraw){
  const want = games.flatMap(g => {
    const key = gameKey(g.league, g.id), entry = playoffDetails.get(key);
    const p = mergePlayoffs(entry?.value, g.playoff);
    if (!p) return [];
    const summaryStatus = p.multiple && !playoffSeriesStatus(g, g.playoff);
    const stateChanged = summaryStatus && entry?.at != null && (entry.state !== g.state || entry.final !== g.officialFinal);
    const maxAge = stateChanged ? 0 : STANDINGS_MS;
    if (entry?.at != null && Date.now() - entry.at < maxAge) return [];
    return !p.round || p.multiple && (!p.game || summaryStatus) ? [{ g, key, maxAge }] : [];
  }).slice(0, 6);
  let changed = false;
  await runPool(want, 3, async ({ g, key, maxAge }) => {
    const before = playoffDetails.get(key)?.value;
    const after = await cachedResponse(playoffDetails, key, maxAge, async () => {
      const summary = await gameSummary(g.league, g.id);
      if (!summary?.header?.competitions?.length) throw new Error('Playoff details unavailable');
      playoffDetails.get(key).state = g.state;
      playoffDetails.get(key).final = g.officialFinal;
      return mergePlayoffs(playoffDetails.get(key)?.value, summaryPlayoff(summary)) || g.playoff;
    });
    if (after !== before) changed = true;
  });
  if (changed) redraw();
}
function loadGamePlayoffRound(game, g){
  if (!g.playoff || g.playoff.round) return;
  const date = new Date(g.comp.date);
  if (!Number.isFinite(+date)) return;
  const { year, month, day } = etParts(date);
  const { league, id } = game;
  const query = new URLSearchParams(sbQuery(league));
  query.set('dates', year + month + day);
  const url = `${API}/${SPORT[league]}/${league}/scoreboard?${query}`;
  cachedResponse(playoffRoundBoards, url, STANDINGS_MS, () => getEvents(url)).then(board => {
    const event = board.events.find(e => String(e.id) === String(id));
    const playoff = playoffOf(event);
    if (!playoff) return;
    rememberPlayoff(league, id, playoff);
    if (isCurrentGame(game)) renderGame(game);
  }).catch(() => {});
}
function playIds(s, league){
  return (sportOf(league)?.playIds || espnPlayIds)(s, league);
}
const agoText = ms => { const sec = Math.max(0, Math.round(ms / 1000)); return sec < 60 ? `${sec}s ago` : `${Math.floor(sec / 60)}m ${sec % 60}s ago`; };
const fmtClock = d => d.toLocaleTimeString([], { hour:'numeric', minute:'2-digit', second:'2-digit' });
const fmtClockTz = d => d.toLocaleTimeString([], { hour:'numeric', minute:'2-digit', timeZoneName:'short' }); // "11:19 AM HST"
// Updates the live status line every second without redrawing the page.
function tickLive(){
  const el = document.getElementById('livebar');
  if (!el || !page.fetchedAt) return;
  if (page.sit && page.sitAt != null && Date.now() - page.sitAt >= SITUATION_KEEP_MS) {
    page.sit = null;
    renderGame(page);
    return;
  }
  const age = Date.now() - page.fetchedAt;
  const stale = age > 30e3 || page.failures > 0;
  el.className = 'livebar' + (stale ? ' stale' : '');
  // One line: how fresh this page is, and the time on ESPN's data
  const espn = page.espnAt ? ` · ESPN ${fmtClockTz(page.espnAt)}` : '';
  const delayed = page.sit && page.sitDelayed && Date.now() - page.sitDelayedSince >= SITUATION_DELAY_NOTE_MS ? ' · situation delayed' : '';
  el.title = `Last updated ${fmtClock(page.fetchedAt)}${page.espnAt ? `, ESPN data as of ${fmtClock(page.espnAt)}` : ''}${delayed ? `, scoreboard details as of ${fmtClock(new Date(page.sitAt))}` : ''}`;
  el.innerHTML = stale
    ? `<span class="dot"></span><b>Updates delayed</b> · updated ${esc(agoText(age))} · retrying`
    : `<span class="dot"></span><b>Live</b> · updated <span class="ago">${esc(agoText(age))}</span>${esc(espn + delayed)}`;
}
setInterval(tickLive, 1000);

/* ---------- Break clock ---------- */
// During halftime, intermissions, breaks between periods or innings, and timeouts, the game page counts down an
// estimate of the time left, marked "~". It starts from the ESPN wallclock of the play that began the break
// (or when this page first saw the break) and says "Back any moment" once the estimate runs out.
const BREAK_SECS = { // typical lengths, TV breaks included
  nba:  { half:15*60, period:130, timeout:120 },
  wnba: { half:15*60, period:120, timeout:120 },
  nfl:  { half:13*60, period:120, timeout:120, twoMin:160 }, // two-minute warning: about 2:40 to the next snap (SEA–SF, Nov 2026)
  'college-football': { half:20*60, period:120, timeout:120, twoMin:160 },
  nhl:  { period:18*60, ot:60, playoffOt:18*60, timeout:120 },
  mlb:  { inning:140 },
  soccer: { half:15*60 },
};
/* Basketball breaks from the model: halftime and period breaks from the game status, timeouts from the last play.
   ESPN logs substitutions after a timeout at the same moment, so the timeout behind them counts. Mandatory and extra
   team timeouts share one label ("Full Timeout"): a period's third or later is short; otherwise national TV runs
   longer. */
function basketballBreak(g, m, L){
  const period = g.comp.status?.period || 0, plays = m?.plays || [];
  let last = plays.at(-1), kind = null, secs = 0;
  if (g.st.name === 'STATUS_HALFTIME' && L.half) [kind, secs] = ['Halftime', L.half];
  else if (endOfPeriod(g)) { if (L.period) [kind, secs] = ['Break', period === 2 ? L.half : L.period]; }
  else if (L.timeout && last) {
    if (last.label === 'Substitution') {
      let i = plays.length - 1;
      while (plays[i]?.label === 'Substitution') i--;
      const before = plays[i];
      if (last.period && last.clock && before?.period === last.period && before?.clock === last.clock) last = before;
    }
    if (!last.period || !period || last.period === period) {
      secs = basketballTimeoutLength(g, plays, last, L.timeout);
      const caller = secs && !/official|\btv\b|media/i.test(`${last.label} ${last.text}`) && last.teamId != null
        ? [g.away, g.home].find(c => String(c?.team?.id) === last.teamId)?.team?.abbreviation : '';
      if (secs) kind = caller ? `${caller} timeout` : 'Timeout';
    }
  }
  if (!kind) return null;
  return { kind, secs, period, playId:last?.id, wallclockMs:last?.wallclockMs ?? null,
    periodEnd:PERIOD_END_PLAY.test(last?.label || '') && (!last?.period || !period || last.period === period) };
}
function basketballTimeoutLength(g, plays, play, fallback){
  const type = play.label, description = play.text;
  if (/^end of\b/i.test(type) || !/\btimeout\b/i.test(type)) return 0;
  if (/\b30[\s-]*(?:seconds?|secs?)\b/i.test(type) || /\b30[\s-]*(?:seconds?|secs?)\s+timeout\b/i.test(description)) return 30;
  if (g.league === 'nba' && type === 'Full Timeout' && play.period) {
    if (plays.filter(p => p.period === play.period && p.label === 'Full Timeout').length > 2) return 75;
    if (play.period <= 4) return bcList(g.comp).some(b => b.market === 'national' && !isPackage(g.league, b.name)) ? 195 : 165;
  }
  return fallback;
}
/* NHL TV timeouts come at the first stoppage after 6, 10 and 14 minutes of each period, but ESPN often doesn't log them.
   So when play is stopped and this is the first stoppage past one of those marks, expect a TV timeout. None comes
   after an icing or during a power play (it waits for the next even-strength stoppage), and a team timeout or one
   ESPN did log at that mark counts as it. */
const NHL_TV_MARKS = [6, 10, 14];
function nhlLikelyTvTimeout(g, rawLast){
  if (g.league !== 'nhl' || !rawLast) return false;
  const m = hockeyGame(g), plays = m?.plays || [], last = plays.find(p => p.id === String(rawLast.id));
  if (!last || last.kind !== 'stoppage' || /icing|timeout/i.test(last.text)) return false;
  const per = last.period;
  if (!per || last.shootout || (per >= 4 && !m.postseason)) return false;
  const at = p => p.t - (per - 1) * 20; // minutes into the period
  const now = at(last), mark = [...NHL_TV_MARKS].reverse().find(x => now >= x);
  if (mark == null) return false;
  // A power play at that moment (uneven numbers on the ice) puts the TV timeout off to a later stoppage
  const pen = nhlPenaltyState(g);
  const uneven = p => { const on = pen.activeAt(p.t), teams = nhlSides(g).map(t => on.filter(x => x.team === t.id).length); return teams[0] !== teams[1]; };
  // an earlier eligible stoppage past this mark already was the TV timeout, as is a timeout logged there
  const earlier = plays.filter(p => p !== last && p.period === per && at(p) >= mark && at(p) <= now &&
    (/timeout/i.test(p.text) || p.kind === 'stoppage' && !/icing/i.test(p.text) && !uneven(p)));
  if (earlier.length) return false;
  return !uneven(last);
}
// A period is over: ESPN's status says so, or the sport's own reading of it does (the NHL keeps "End of Regulation"
// in progress)
function endOfPeriod(g){
  const { st } = g;
  return endedNumberedPeriod(st) || (st.name === 'STATUS_IN_PROGRESS' && !!sportOrDefaults(g.league).periodEnded?.(g, st.shortDetail || st.detail || ''));
}
function nhlIntermissionLabel(g){
  if (!endOfPeriod(g)) return '';
  const period = periodNumber(g.comp.status?.period);
  if (period == null) return '';
  if (period <= 2) return ordinal(period) + ' Intermission';
  if (period === 3) return 'End of Regulation';
  if (period === 4) return 'End of OT';
  return g.s.header?.season?.type === 3 ? 'End of ' + (period - 3) + 'OT' : 'End of Shootout';
}
function breakInfo(g){
  if (g.state !== 'in') return null;
  const L = BREAK_SECS[g.league] || (SPORT[g.league] === 'soccer' ? BREAK_SECS.soccer : null), sport = sportOf(g.league);
  if (!L || !sport) return null;
  const stop = sport.breakStop(g, L);
  return stop && trackGameBreak(stop, g.breakSeen || {});
}
// seen: when this page first saw each break (kept with the game)
function trackGameBreak({ kind, secs, period, playId, wallclockMs:wall, periodEnd }, breakSeen){
  // One two-minute warning a half: the same key before and after ESPN logs it, so the clock doesn't restart.
  const key = kind === 'Two-minute warning' ? `${kind}|${period}` : `${kind}|${period}|${playId ?? ''}`;
  // A wallclock in the future or over an hour old isn't a useful start; use when this page first saw the break.
  const now = Date.now(), seen = breakSeen[key] ||= now;
  const hasWallclock = Number.isFinite(wall) && wall <= now + 5e3 && now - wall < H;
  const start = hasWallclock ? Math.min(wall, seen) : seen;
  const timedEndPlay = hasWallclock && periodEnd;
  return { kind, start, secs, timedEndPlay };
}
function gamePollDelay(brk){
  // Stay at full speed for short breaks, or if we can't tell how long a break has already lasted.
  if (!brk?.timedEndPlay || brk.secs < 5*60) return LIVE_MS;
  const untilResumeWindow = brk.start + brk.secs*1000 - Date.now() - BREAK_RESUME_WINDOW_MS;
  return Math.max(LIVE_MS, Math.min(LONG_BREAK_POLL_MS, untilResumeWindow));
}
const clockText = sec => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
function breakText(b, now = Date.now()){
  const left = Math.round(b.secs - (now - b.start) / 1000);
  return left > 0 ? `~${clockText(left)} left` : 'Back any moment';
}
function tickBreak(){
  const el = document.getElementById('breakclock');
  if (el && page.brk) el.textContent = breakText(page.brk);
}
setInterval(tickBreak, 1000);

function isCurrentGame(game){
  const r = currentRoute();
  return page === game && r.name === 'game' && r.league === game.league && r.id === game.id;
}
function footballChangeOfPossession(g){
  const last = footballGame(g).plays.at(-1);
  const from = last?.start?.teamId, to = last?.end?.teamId;
  return from != null && to != null && from !== to ? to : '';
}

async function loadGameSituation(game){
  if (game.situationPending) return;
  game.situationPending = true;
  const key = game.sitKey, playAtRequest = game.lastPlayId;
  let event, at;
  try {
    const sb = await leagueScoreboard(game.league, game.sitAt == null ? SCOREBOARD_MS : 0);
    at = scoreboards.get(game.league).at;
    event = sb.events.find(e => String(e.id) === game.id);
  } catch {
    // Gamecast can render from the summary alone.
  } finally {
    game.situationPending = false;
  }
  if (!isCurrentGame(game) || game.sitKey !== key) return;
  const comp = event?.competitions?.[0], status = comp?.status || event?.status;
  recordFinal(game.league, game.id, status?.type, comp?.competitors?.find(c => c.homeAway === 'home'),
    comp?.competitors?.find(c => c.homeAway === 'away'), game.league, at, Date.parse(event?.lastUpdatedAt), event);
  if (gameCtx(game).state !== 'in') game.sit = null;
  else {
    const summary = game.s.header.competitions[0];
    const period = summary.status?.period;
    const samePeriod = !status?.period || !period || Number(status.period) === Number(period);
    const sameScore = (comp?.competitors || []).every(c => {
      const latest = summary.competitors.find(s => s.homeAway === c.homeAway);
      const score = scoreOf(c.score), summaryScore = scoreOf(latest?.score);
      return score == null || summaryScore == null || String(score) === String(summaryScore);
    });
    const situation = samePeriod && sameScore ? comp?.situation : null;
    const boardPlay = String(situation?.lastPlay?.id ?? '');
    const stalePlay = boardPlay !== game.lastPlayId && (playAtRequest !== game.lastPlayId || game.seen.has(boardPlay));
    const receivingTeam = sportOrDefaults(game.league).possession && situation?.possession && footballChangeOfPossession(game);
    const stalePossession = receivingTeam && receivingTeam !== String(situation.possession);
    setSitDelayed(game, !situation || stalePlay || !!stalePossession);
    if (!game.sitDelayed) {
      game.sit = situation;
      game.sitAt = at;
    }
  }
  renderGame(game);
}

async function showGame(league, id){
  const active = beginPageLoad();
  const game = openPage('game', league, id);
  if (document.hidden && game.s) { schedule(() => showGame(league, id), LIVE_MS); return; }
  if (!game.s) $('#app').innerHTML = `<a class="back" href="#/">← All games</a><div class="loading">Loading game…</div>`;
  try {
    const [s] = await Promise.all([gameSummary(league, id), restoreFinals()]);
    if (!active()) return;
    const hc = s?.header?.competitions?.[0];
    if (!Array.isArray(hc?.competitors)) throw new Error('Game data unavailable');
    rememberMatchupSeries(league, id, s.seasonseries);
    const rawState = hc.status?.type?.state || 'pre';
    const previousState = game.s?.header.competitions[0].status?.type?.state;
    const date = new Date(hc.date || 0);
    const ids = playIds(s, league);
    game.fresh = game.seen ? new Set(ids.filter(x => !game.seen.has(x))) : new Set();
    game.seen = new Set(ids);
    game.s = s;
    game.playoff = summaryPlayoff(s);
    rememberPlayoff(league, id, game.playoff);
    game.fetchedAt = new Date(); game.failures = 0;
    game.espnAt = s.meta?.lastUpdatedAt ? new Date(s.meta.lastUpdatedAt) : null;
    const home = hc.competitors.find(c => c.homeAway === 'home'), away = hc.competitors.find(c => c.homeAway === 'away');
    recordFinal(league, id, hc.status?.type, home, away, 'summary', game.fetchedAt.getTime(), game.espnAt?.getTime(),
      { id, date:hc.date, season:s.header.season, competitions:[hc], playoff:game.playoff });
    const g = gameCtx(game), { state } = g;
    const sitKey = `${hc.status?.period ?? ''}|${scoreOf(home?.score) ?? ''}|${scoreOf(away?.score) ?? ''}`;
    const lastPlayId = ids.at(-1);
    if (state !== 'in' || game.sitKey !== sitKey) game.sit = null;
    else if (game.sit && game.lastPlayId !== lastPlayId) {
      // Position and counts can change on every play. Keep only football's scoreboard-only timeout totals.
      const { homeTimeouts, awayTimeouts } = game.sit;
      game.sit = sportOrDefaults(league).possession && (homeTimeouts != null || awayTimeouts != null) ? { homeTimeouts, awayTimeouts } : null;
      setSitDelayed(game, true);
    }
    game.sitKey = sitKey;
    game.lastPlayId = lastPlayId;
    loadGameBay(game, g);
    if (!game.tab || (leagueOf(league).gamecastAtStart && game.tab === 'preview' && previousState === 'pre' && state === 'in')) {
      game.tab = state === 'in' ? 'gamecast' : state === 'post' ? 'box' : 'preview';
    }
    renderGame(game);
    loadGamePlayoffRound(game, g);
    loadGameRooting(game, g);
    setUpdated(state === 'in' ? ' · live' : '');
    if (rawState === 'in') {
      schedule(() => showGame(league, id), gamePollDelay(game.brk));
      if (state === 'in' && sportOrDefaults(league).liveSituation) loadGameSituation(game).catch(e => console.warn(e.message));
    } else if (rawState === 'pre' && date - Date.now() < H) {
      schedule(() => showGame(league, id), 60e3);
    }
    const extraFail = e => console.warn(`Extra game data didn't load: ${e.message}`);
    const sport = sportOrDefaults(league);
    sport.loadExtras(game, g, state, extraFail);
    if (sport.insightLogs && state !== 'pre') fbLoadInsights(game, g).catch(extraFail); // players' earlier games, for the insights
  } catch (e) {
    if (!active()) return;
    if (!$('#app .score-hero')) $('#app').innerHTML = `<a class="back" href="#/">← All games</a><div class="err">Couldn't load this game (${esc(e.message)}). Retrying…</div>`;
    game.failures++;
    tickLive();
    const live = game.s?.header?.competitions?.[0]?.status?.type?.state === 'in';
    schedule(() => showGame(league, id), live ? Math.min(30e3, LIVE_MS * 2 ** Math.min(game.failures, 3)) : 20e3);
  }
}

function loadGameBay(game, { comp, home, away, state }){
  const { league, id, s } = game, date = new Date(comp.date || 0);
  const bay = { league, date, id, bay:isFinite(date) ? bayArea(league, date, bcList(comp), side(home), side(away)) : null };
  const regional = state !== 'post' && !!bayRules(league).sameSlot && bay.bay?.regional;
  const broadcast = regional ? `${date.toISOString()}|${bay.bay.net}` : null;
  game.bay = game.regionalBay?.broadcast === broadcast ? game.regionalBay.result : bay.bay;
  if (!showBayTV || !regional) return;
  refineBay([bay]).then(() => {
    if (!isCurrentGame(game) || game.s !== s) return;
    game.regionalBay = { broadcast, result:bay.bay };
    game.bay = bay.bay;
    renderGame(game);
  });
}

/* Team colors for charts: readable on the current background and clearly different from each other.
   Similar primaries (Heat and Cavs are both wine red) switch one team to its alternate color. */
function isDarkTheme(){
  const t = document.documentElement.dataset.theme;
  return t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
}
const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const hexOf = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const luminance = hex => { const [r, g, b] = rgbOf(hex).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
const mixHex = (hex, to, amt) => hexOf(rgbOf(hex).map((v, i) => v + (rgbOf(to)[i] - v) * amt));
const colorDist = (a, b) => { const x = rgbOf(a), y = rgbOf(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
function visibleColor(hex){
  if (!hex) return null;
  const dark = isDarkTheme(), L = luminance(hex);
  if (dark && L < .03) return mixHex(hex, '#ffffff', .55);  // near-black on a dark page
  if (dark && L < .1) return mixHex(hex, '#ffffff', .22);   // dark colors: a little lighter
  if (!dark && L > .75) return mixHex(hex, '#000000', .35); // near-white or pale on a light page
  return hex;
}
function teamColors(awayTeam, homeTeam){
  const pick = t => [hexColor(t?.color), hexColor(t?.alternateColor)].filter(Boolean).map(visibleColor);
  const a = pick(awayTeam), h = pick(homeTeam);
  let ac = a[0] || '#5b6b8c', hc = h[0] || '#c2410c';
  if (colorDist(ac, hc) < 70) {
    const h2 = h.find(c => colorDist(ac, c) >= 70);           // home team's alternate color
    const a2 = !h2 && a.find(c => colorDist(c, hc) >= 70);    // or the away team's
    if (h2) hc = h2; else if (a2) ac = a2; else hc = isDarkTheme() ? '#e8e6e1' : '#555a66'; // last resort: neutral
  }
  return { ac, hc };
}

/* Everything the renderers need to draw a game, from the page's game:
     s, comp, home, away, st, state, officialFinal, playoff   the summary and what it says, finals settled
     league, id, byId(teamId), ac, hc                          the league, the teams, their chart colors
     ui                                                        what's selected on the page (see NO_UI)
     sit, rooting, bay                                         the live situation, fan picks, Bay Area TV
     brk, breakSeen                                            the break on now (renderGame fills it in), breaks seen
     nx, px, fbi, pwhl, hockeyPlays, hockeyNames                            NHL and preview side data, players' game logs, PWHL Game Center */
function gameCtx(game){
  const { league, id, tab, period, shotTeam, soccerShow, open, fresh } = game, ui = { tab, period, shotTeam, soccerShow, open, fresh };
  const gameCenter = leagueOf(league).gameCenter;
  const s = gameCenter ? pwhlGameData(game.s, game.pwhl) : game.s, comp = s.header.competitions[0];
  const cs = comp.competitors || [];
  let home = cs.find(c => c.homeAway === 'home') || cs[0];
  let away = cs.find(c => c.homeAway === 'away') || cs[1];
  const final = confirmedFinals.get(gameKey(league, id))?.result;
  // a game ESPN hasn't made official yet but that's over shows as final (see decidedFinal)
  const done = !final && decidedFinal(league, comp.status, away?.score, home?.score, s.header?.season?.type);
  const st = final?.status || (done ? { ...(comp.status?.type || {}), state:'post', completed:true, name:'STATUS_FINAL', shortDetail:done, detail:done, description:'Final' } : comp.status?.type || {});
  // ESPN may not have marked the winner yet: the higher score wins (a tie stays a tie)
  if (final) {
    home = { ...home, ...final.home };
    away = { ...away, ...final.away };
  } else if (done) [home, away] = withWinners(home, away);
  const { ac, hc } = teamColors(away?.team, home?.team);
  const rooting = localBias && game.rooting?.region === fanRegionId() ? game.rooting.items : [];
  const playoff = mergePlayoffs(playoffDetails.get(gameKey(league, id))?.value, game.playoff);
  const officialFinal = !!final || isConfirmedFinal(comp.status?.type, home, away);
  return { s, comp, home, away, st, state:st.state || 'pre', league, id, ac, hc, rooting, playoff, ui, sit:game.sit, bay:game.bay,
    brk:null, breakSeen:(game.breakSeen ||= {}), nx:game.nx, px:game.px, fbi:game.fbi, pwhl:game.pwhl,
    officialFinal, hockeyPlays:gameCenter ? pwhlModelPlays(game.s, game.pwhl) : null, hockeyNames:gameCenter ? pwhlModelNames(s, game.pwhl) : null, byId: id => (String(home?.team?.id) === String(id) ? home : String(away?.team?.id) === String(id) ? away : null) };
}

/* Stat definitions, at the very bottom of every game page, for the abbreviations and derived stats this app shows */
const GLOSSARY = {
  pwhl: [
    ['SOG', 'Shots on goal: saved shots plus goals.'],
    ['Att', 'Shots on goal plus blocked shots. The league doesn\'t list shots that miss the net.'],
    ['xG', 'Expected goals: each shot on goal\'s chance of going in, from its distance, angle and type, added up. Fitted on three seasons of PWHL shots; leaves out empty-net goals and the shootout.'],
    ['HD', 'High-danger chances: shots on goal from the inner slot, within 25 feet and 45° of the net.'],
    ['GSAx', 'Goals saved above expected: the xG a goalie faced minus the goals she allowed. Positive is good.'],
    ['PIM', 'Penalty minutes.'],
    ['TOI', 'Time on ice.'],
    ['SV%', 'Save percentage.'],
  ],
  nhl: [
    ['SOG', 'Shots on goal: saved shots plus goals.'],
    ['Att', 'Shot attempts: shots on goal, misses and blocked shots (Corsi).'],
    ['Even-strength share', 'A team\'s share of shot attempts with equal skaters, adjusted for score: a trailing team piles up attempts, so a leader\'s count a little more and a trailer\'s a little less.'],
    ['xG', 'Expected goals: each unblocked shot\'s chance of going in, from its distance, angle and type, added up. Fitted on ESPN shot data; leaves out blocked shots, empty-net shots and the shootout.'],
    ['HD', 'High-danger chances: unblocked attempts from the inner slot, within 25 feet and 45° of the net.'],
    ['GSAx', 'Goals saved above expected: the xG a goalie faced minus the goals he allowed. Positive is good.'],
    ['L1–L4, D1–D3', 'Forward lines and defense pairs at five-on-five, from who was on the ice at faceoffs.'],
    ['PP1, PK1', 'Power-play and penalty-kill units, from faceoffs with uneven numbers.'],
    ['FO', 'Faceoffs the unit was on the ice for together (or faceoffs won, on the last play).'],
    ['GF / GA', 'Goals for and against while most of that unit was on the ice, at its own strength.'],
    ['OZ', 'Offensive-zone starts: the share of a unit\'s faceoffs in either end that were in the offensive zone. Worked out from why play stopped.'],
    ['PP% / PK%', 'Power-play and penalty-kill percentage this season; "Tonight 1/3" is power-play goals on chances tonight.'],
    ['PIM', 'Penalty minutes.'],
    ['TOI', 'Time on ice.'],
    ['SV% / GAA', 'Save percentage; goals against average per 60 minutes.'],
    ['TOL', 'Timeouts left: away on the left, home on the right.'],
  ],
  nba: [['TOL', 'Timeouts left: away on the left, home on the right. NBA: 7 a game (at most 4 in the 4th quarter), 2 per overtime; WNBA: 5, 2 per overtime.']],
  nfl: [['TOL', 'Timeouts left: away on the left, home on the right. 3 per half.']],
};
function statGlossary(g){
  const list = GLOSSARY[leagueOf(g.league).glossary || g.league] || [];
  if (!list.length) return '';
  return `<div class="glossary"><h4>Stat definitions</h4><dl>${list.map(([k, d]) => `<dt>${esc(k)}</dt><dd>${esc(d)}</dd>`).join('')}</dl></div>`;
}
// Draws the game page, if this game is still the one on screen
function renderGame(game){
  if (!game.s || !isCurrentGame(game)) return;
  const g = gameCtx(game), tabs = tabList(g);
  if (!tabs.some(t => t.key === game.tab)) game.tab = g.ui.tab = tabs[0].key;
  game.brk = g.brk = breakInfo(g);
  document.title = `${g.away?.team?.abbreviation} ${g.away?.score ?? ''} – ${g.home?.team?.abbreviation} ${g.home?.score ?? ''} · ${APP_NAME}`;
  const panel = tabs.find(t => t.key === game.tab).render(g);
  const html = `${backLink(undefined, Object.fromEntries([g.away, g.home].filter(x => x?.team).map(x => [x.team.id, x.team.displayName])))}
    ${hero(g)}
    ${renderGameRooting(g)}
    <div class="tabs" role="tablist">${tabs.map(t => `<button class="tab" role="tab" data-tab="${t.key}" aria-selected="${t.key===game.tab}">${esc(t.label)}</button>`).join('')}</div>
    <div class="panel" role="tabpanel">${panel}${pwhlSource(g)}</div>${statGlossary(g)}`;
  if (game.html !== html || !$('#app .score-hero')) {
    $('#app').innerHTML = html;
    game.html = html;
    linkPlayerNames($('#app .panel'), g.league, playerNameIndex(game));
    wireGame(game);
  }
  if (game.tab === 'preview') loadRecentForm(game, g);
  tickLive();
  tickBreak();
}

function tabList(g){
  const box = { key:'box', label:sportOrDefaults(g.league).boxLabel, render:renderBox };
  const team = { key:'team', label:'Team Stats', render:renderTeamStats };
  const plays = { key:'plays', label:'Play-by-Play', render:renderPlays };
  const summary = { key:'summary', label:'Summary', render:renderSummary };
  const pregame = { key:'preview', label:'Pregame', render:renderPreview }; // injuries, scratches, leaders and streaks going in
  if (g.state === 'in') return [{ key:'gamecast', label:'Gamecast', render:renderGamecast }, box, team, plays, pregame];
  if (g.state === 'post') return [box, team, summary, plays, pregame];
  return [{ key:'preview', label:'Preview', render:renderPreview }];
}

function breakClock({ brk }){
  if (!brk) return '';
  const label = /timeout$|warning$/i.test(brk.kind) || brk.kind === 'Between innings' ? `${brk.kind} · ` : '';
  return `<div class="brk" title="Estimated from a typical ${esc(brk.kind.toLowerCase())} length">${esc(label)}<span id="breakclock" class="num"></span></div>`; // filled in by tickBreak, so the page markup stays the same each second
}
const FOOTBALL_ICON = '<svg width="18" height="12" viewBox="0 0 18 12" aria-hidden="true"><ellipse cx="9" cy="6" rx="8.5" ry="5.5" fill="#8b4513"/><path d="M5 6h8M7 4.5v3M9 4.5v3M11 4.5v3" stroke="#fff" stroke-width="1.1" stroke-linecap="round"/></svg>';
// "11:20 - 2nd" stacked: the clock large, the period under it
function liveStatus(text){
  const m = String(text || '').match(/^(\d{1,2}:\d{2}(?:\.\d)?)\s+-\s+(.+)$/);
  return m ? `<div class="st status-live clockst">${esc(m[1])}</div><div class="per">${esc(m[2])}</div>` : `<div class="st status-live">${esc(text)}</div>`;
}
/* Timeouts left, for the game header while a game is on. Football from ESPN's live situation; basketball and hockey
   counted from the play-by-play against each league's allowance. Baseball and soccer have no team timeouts. */
function timeoutsLeft(g, c){
  if (g.state !== 'in' || !c) return null;
  const side = c.homeAway === 'home' ? 'home' : 'away', per = Number(g.comp.status?.period) || 1;
  return sportOrDefaults(g.league).timeoutsLeft?.(g, c, side, per) || null;
}
// Timeouts left as numbers in the middle of the header, under the clock: away (left) · TOL · home (right), like the teams
// Hockey shots on goal the same way, under the clock (and under TOL): away · SOG · home
function sogMid(g){
  return g.state === 'pre' ? '' : sportOrDefaults(g.league).heroStats?.(g) || '';
}
function tolMid(g){
  const a = timeoutsLeft(g, g.away), h = timeoutsLeft(g, g.home);
  if (!a || !h) return '';
  const label = `Timeouts left: ${g.away?.team?.abbreviation} ${a.left} of ${a.max}, ${g.home?.team?.abbreviation} ${h.left} of ${h.max}`;
  return `<div class="tol" title="${esc(label)}" aria-label="${esc(label)}"><b class="num">${a.left}</b><span>TOL</span><b class="num">${h.left}</b></div>`;
}
// My team won: a banner in its color with a burst of confetti (only with Local bias on)
function winBanner(g){
  if (g.state !== 'post') return '';
  const c = [g.away, g.home].find(x => x?.winner && isMine(g.league, x.team?.id));
  if (!c) return '';
  const color = hexColor(c.team?.color) || TEAMS.find(t => t.league === g.league && String(t.id) === String(c.team?.id))?.color || 'var(--live)';
  const name = leagueOf(g.league).schoolNames ? c.team?.location || c.team?.shortDisplayName : c.team?.name || c.team?.shortDisplayName;
  const bits = Array.from({ length:14 }, (_, i) => `<i style="--x:${(i * 37) % 100}%;--d:${(i % 5) * .12}s;--r:${(i * 53) % 360}deg"></i>`).join('');
  return `<div class="winbanner" style="--tc:${color}"><span class="confetti" aria-hidden="true">${bits}</span>${esc(name)} win!</div>`;
}
function hero(g){
  const { comp, home, away, state } = g;
  const st = g.st || comp.status?.type || {}; // the normalized status: a decided game reads Final (see decidedFinal)
  const football = state === 'in' ? footballGame(g) : null;
  const possession = football?.situation?.teamId || (football && !football.plays.length && [home, away].find(c => c?.possession)?.team?.id);
  const t = (c) => {
    if (!c) return '<div></div>';
    const cls = state === 'post' ? (c.winner ? 'win' : 'lose') : '';
    const rec = recOf(c);
    const poss = possession && String(possession) === String(c.team?.id);
    // College teams by school ("Stanford", not "Stanford Cardinal"); record and rank on one line
    const L = leagueOf(g.league);
    const name = L.schoolNames ? c.team?.location || c.team?.shortDisplayName : c.team?.shortDisplayName || c.team?.displayName;
    // Pro teams: city over mascot ("San Jose" / "Sharks"), so both sides take the same two lines
    const twoLine = !L.oneLineNames && !L.schoolNames && c.team?.location && c.team?.name;
    const nameHtml = twoLine ? `${esc(c.team.location)}<br>${esc(c.team.name)}` : esc(name);
    const sub = [rec, divRank(g, c.team?.id)].filter(Boolean).join(' · ');
    return `<div class="hteam ${cls}">${teamLink(g.league, c.team, img(logoOf(c.team), '', c.team?.abbreviation))}
      <div class="tn">${teamLink(g.league, c.team, nameHtml)}${poss ? `<span class="pball" title="Has the ball" aria-label="Has the ball">${FOOTBALL_ICON}</span>` : ''}</div>${sub ? `<div class="tr">${esc(sub)}</div>` : ''}
      ${state !== 'pre' ? `<div class="ts num">${esc(scoreOf(c.score) ?? 0)}</div>` : ''}</div>`;
  };
  const date = new Date(comp.date);
  const sport = sportOrDefaults(g.league), intermission = state === 'in' ? sport.breakLabel?.(g) || '' : '';
  const mid = state === 'pre'
    ? `<div class="st">${esc(fmtTime(date))}</div><div>${esc(fmtDay(date))}</div>`
    : state === 'in' ? `${liveStatus(intermission || st.shortDetail || st.detail)}${breakClock(g)}${sport.liveBadges?.(g) || ''}${tolMid(g)}${sogMid(g)}` : `<div class="st">${esc([sportOrDefaults(g.league).finalDetail(g, st.detail || 'Final'), sportOrDefaults(g.league).finalNote(g)].filter(Boolean).join(' · '))}</div><div>${esc(fmtDay(date))}</div>${sogMid(g)}`;
  const venue = g.s.gameInfo?.venue?.fullName;
  const link = leagueOf(g.league).watchLink, bc = bcOf(comp), watch = link && showBayTV && state !== 'post'
    ? `<div class="baynote"><a class="plink" href="${esc(link.url)}">${esc(link.text)}</a></div>` : '';
  const footer = [esc([venue, bc].filter(Boolean).join(' · ')),
    bayPill(g.bay) + regionMatchup(g.league, away?.team?.id, home?.team?.id)].filter(Boolean).join('<br>');
  return `<div class="score-hero">${playoffLabel(g)}<div class="hero-grid">${t(away)}<div class="hmid">${mid}</div>${t(home)}</div>${winBanner(g)}
    ${linescore(g)}
    ${state === 'in' ? `<div class="livebar" id="livebar" role="status" aria-live="off"></div>` : ''}
    <div class="hero-foot">${footer}${watch}
      ${showBayTV && g.bay?.why ? `<div class="baynote">${esc(g.bay.why)}${g.bay.regional ? ` <a href="https://506sports.com/nfl.php" target="_blank" rel="noopener">See this week's coverage maps</a>` : ''}</div>` : ''}</div></div>`;
}

// "5th in Pacific": from the division table ESPN includes with each game summary (listed in standings order).
function divRank(g, teamId){
  for (const gr of g.s?.standings?.groups || []) {
    const es = gr.standings?.entries || [], i = es.findIndex(e => String(e.id) === String(teamId));
    if (i >= 0 && leagueOf(g.league).rankNeedsGames && !es[i].stats?.some(s => s.name === 'gamesPlayed' && s.value > 0)) continue;
    if (i >= 0) return `${ordinal(i + 1)} in ${shortGroup(String(gr.header || '').replace(/^\d{4}(-\d{2,4})?\s+/, '').replace(/\s+Standings$/i, ''))}`;
  }
  return '';
}
function linescore(g){
  const { home, away, league, state } = g;
  if (state === 'pre' || !home || !away) return '';
  const n = Math.max(home.linescores?.length || 0, away.linescores?.length || 0);
  if (!n) return '';
  const ls = sportOrDefaults(league).lineScore, regs = ls.regulation;
  // every regulation period, blank until played; then the sport's names for overtime (OT, 2OT; ET1, PK; SO)
  const cols = Array.from({ length:Math.max(n, regs) }, (_, i) => i < regs ? String(i + 1) : ls.extraLabel(i, regs, g));
  const mlbExtra = !!ls.hitsErrors;
  const teamHits = c => {
    const t = (g.s?.boxscore?.teams || []).find(x => String(x.team?.id) === String(c.team?.id));
    const bat = (t?.statistics || []).find(gp => gp.name === 'batting');
    const fld = (t?.statistics || []).find(gp => gp.name === 'fielding');
    const get = (gp, ab) => (gp?.stats || []).find(z => z.abbreviation === ab)?.displayValue;
    return { h: c.hits ?? get(bat, 'H') ?? '', e: c.errors ?? get(fld, 'E') ?? '' };
  };
  const row = c => {
    const ls = c.linescores || [];
    const x = mlbExtra ? teamHits(c) : null;
    return `<tr><td>${esc(c.team?.abbreviation)}</td>${cols.map((_, i) => `<td>${esc(ls[i]?.displayValue ?? (ls[i]?.value ?? ''))}</td>`).join('')}
      <td><b>${esc(scoreOf(c.score) ?? '')}</b></td>${mlbExtra ? `<td>${esc(x.h)}</td><td>${esc(x.e)}</td>` : ''}</tr>`;
  };
  return `<div class="tablewrap line"><table><thead><tr><th></th>${cols.map(c => `<th>${c}</th>`).join('')}<th>${mlbExtra ? 'R' : 'T'}</th>${mlbExtra ? '<th>H</th><th>E</th>' : ''}</tr></thead>
    <tbody>${row(away)}${row(home)}</tbody></table></div>`;
}

function wireGame(game){
  $('#app').querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
    game.fresh.clear(); game.tab = b.dataset.tab; renderGame(game);
    // Load preview details when the Pregame tab first opens.
    if (game.tab !== 'preview' || !game.s) return;
    sportOrDefaults(game.league).loadPreview(game, gameCtx(game))?.catch(e => console.warn(e.message));
  });
  $('#app').querySelectorAll('details[data-id]').forEach(d => d.addEventListener('toggle', () => {
    const id = d.dataset.id;
    if (d.open) { game.open.add(id); game.open.delete('closed-' + id); } else { game.open.delete(id); game.open.add('closed-' + id); }
  }));
  $('#app').querySelectorAll('[data-period]').forEach(b => b.onclick = () => { game.fresh.clear(); game.period = b.dataset.period; renderGame(game); });
  $('#app').querySelectorAll('[data-soccer-show]').forEach(b => b.onclick = () => { game.fresh.clear(); game.soccerShow = b.dataset.soccerShow; renderGame(game); });
  $('#app').querySelectorAll('[data-shot]').forEach(b => b.onclick = () => { game.fresh.clear(); game.shotTeam = b.dataset.shot; renderGame(game); });
}
