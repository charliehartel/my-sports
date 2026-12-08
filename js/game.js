/* ---------- Game view ---------- */
let view = {};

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
    if (isCurrentGame(game)) renderGame();
  }).catch(() => {});
}
function playIds(s){
  if (s.drives) return [...(s.drives.previous || []), ...(s.drives.current ? [s.drives.current] : [])].flatMap(d => (d.plays || []).map(p => String(p.id)));
  return (s.plays || []).map(p => String(p.id));
}
const agoText = ms => { const sec = Math.max(0, Math.round(ms / 1000)); return sec < 60 ? `${sec}s ago` : `${Math.floor(sec / 60)}m ${sec % 60}s ago`; };
const fmtClock = d => d.toLocaleTimeString([], { hour:'numeric', minute:'2-digit', second:'2-digit' });
const fmtClockTz = d => d.toLocaleTimeString([], { hour:'numeric', minute:'2-digit', timeZoneName:'short' }); // "11:19 AM HST"
// Updates the live status line every second without redrawing the page.
function tickLive(){
  const el = document.getElementById('livebar');
  if (!el || !view.fetchedAt) return;
  if (view.sit && view.sitAt != null && Date.now() - view.sitAt >= SITUATION_KEEP_MS) {
    view.sit = null;
    renderGame();
    return;
  }
  const age = Date.now() - view.fetchedAt;
  const stale = age > 30e3 || view.failures > 0;
  el.className = 'livebar' + (stale ? ' stale' : '');
  // One line: how fresh this page is, and the time on ESPN's data
  const espn = view.espnAt ? ` · ESPN ${fmtClockTz(view.espnAt)}` : '';
  const delayed = view.sit && view.sitDelayed && Date.now() - view.sitDelayedSince >= SITUATION_DELAY_NOTE_MS ? ' · situation delayed' : '';
  el.title = `Last updated ${fmtClock(view.fetchedAt)}${view.espnAt ? `, ESPN data as of ${fmtClock(view.espnAt)}` : ''}${delayed ? `, scoreboard details as of ${fmtClock(new Date(view.sitAt))}` : ''}`;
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
function gameFlatPlays(s){
  if (s.drives) return [...(s.drives.previous || []), ...(s.drives.current ? [s.drives.current] : [])].flatMap(d => d.plays || []);
  return s.plays || [];
}
function samePlayClock(a, b){
  return a?.period?.number && a.clock?.displayValue &&
    a.period.number === b?.period?.number && a.clock.displayValue === b.clock?.displayValue;
}
// Who called a team timeout, for the header ("NJ timeout"): hockey logs "Timeout - Home", football "Timeout #2 by SEA",
// basketball puts the team on the play. Official, TV and media timeouts have no caller.
function timeoutCaller(g, play){
  const type = play?.type?.text || '', text = play?.text || '';
  if (/official|\btv\b|media/i.test(`${type} ${text}`)) return null;
  if (g.league === 'nhl') {
    const side = text.match(/^timeout\s*-\s*(home|away|visitor)$/i)?.[1]?.toLowerCase();
    return side ? (side === 'home' ? g.home : g.away) : null;
  }
  if (fam(g.league) === 'nfl') return fbTimeoutTeam(g, play);
  return play?.team?.id != null ? [g.away, g.home].find(c => String(c?.team?.id) === String(play.team.id)) || null : null;
}
function timeoutLength(g, plays, play, fallback){
  const type = play?.type?.text || '', description = play?.text || '';
  const nhlTeam = g.league === 'nhl' && (/^timeout\s*-\s*(home|away|visitor)$/i.test(description) || /^team timeout$/i.test(type));
  if (nhlTeam) return 30;
  // Hockey TV timeouts are typed as Stoppage. Elsewhere use the play type so a review that mentions a timeout doesn't start a clock.
  if (/^end of\b/i.test(type) || (!/\btimeout\b/i.test(type) && !(g.league === 'nhl' && /^tv timeout$/i.test(description)))) return 0;
  if (/\b30[\s-]*(?:seconds?|secs?)\b/i.test(type) || /\b30[\s-]*(?:seconds?|secs?)\s+timeout\b/i.test(description)) return 30;
  if (g.league === 'nba' && type === 'Full Timeout' && play.period?.number) {
    // ESPN gives mandatory and additional team timeouts the same label.
    const timeouts = plays.filter(p => p.period?.number === play.period.number && p.type?.text === 'Full Timeout');
    if (timeouts.length > 2) return 75;
    if (play.period.number <= 4) {
      const national = bcList(g.comp).some(b => b.market === 'national' && !isPackage(g.league, b.name));
      return national ? 195 : 165;
    }
  }
  const previous = plays[plays.length - 2];
  if (g.league === 'nfl' && type === 'Timeout' && previous?.type?.text === 'Timeout' &&
      previous.id && play.id && previous.id !== play.id && samePlayClock(play, previous)) {
    // A second charged team timeout during the same dead ball is 30 seconds.
    const chargedTeam = /^timeout #\d+ by (\w+) at /i;
    const firstTeam = previous.text?.match(chargedTeam)?.[1], secondTeam = description.match(chargedTeam)?.[1];
    if (firstTeam && secondTeam && firstTeam !== secondTeam) return 30;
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
/* Football two-minute warning, at 2:00 of the 2nd and 4th quarters. ESPN logs it as its own play; until it does, a clock
   sitting at exactly 2:00 right after a play that started above 2:00 means the warning has just come. */
const isTwoMinPlay = p => p?.type?.id === '75' || /^two[- ]minute warning$/i.test(p?.type?.text || '');
function twoMinuteWarning(g, last){
  if (fam(g.league) !== 'nfl' || !last) return false;
  if (isTwoMinPlay(last)) return true;
  const per = Number(g.comp.status?.period);
  if (![2, 4].includes(per) || last.period?.number !== per || g.comp.status?.displayClock !== '2:00') return false;
  const m = String(last.clock?.displayValue || '').match(/^(\d+):(\d{2})$/);
  return !!m && +m[1] * 60 + +m[2] > 120;
}
function endOfPeriod(g){
  const { st } = g, detail = st.shortDetail || st.detail || '';
  // ESPN sometimes leaves the status in progress and describes the break in the status text.
  return st.name === 'STATUS_END_PERIOD' || (st.name === 'STATUS_IN_PROGRESS' &&
    (/^end of \d/i.test(detail) || g.league === 'nhl' && /^end (?:of )?(?:regulation|ot|overtime|shootout)\b/i.test(detail)));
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
const PERIOD_END_PLAY = /^(?:end (?:of )?(?:(?:\d+(?:st|nd|rd|th)|first|second) )?(?:period|quarter|half)|(?:period|quarter|half) end|half[- ]?time)$/i;
function breakInfo(g){
  if (g.state !== 'in') return null;
  const st = g.st, L = BREAK_SECS[g.league] || (SPORT[g.league] === 'soccer' ? BREAK_SECS.soccer : null);
  if (!L) return null;
  const period = g.comp.status?.period || 0;
  const plays = gameFlatPlays(g.s);
  let last = plays[plays.length - 1];
  let kind = null, secs = 0, inferred = false;
  if (st.name === 'STATUS_HALFTIME' && L.half) [kind, secs] = ['Halftime', L.half];
  else if (endOfPeriod(g)) {
    if (g.league === 'nhl') {
      const ot = period >= 3, playoffs = g.s.header?.season?.type === 3;
      const away = num(scoreOf(g.away?.score)), home = num(scoreOf(g.home?.score));
      // A tied game can continue after regulation or overtime. The shootout ends a regular-season game.
      if (ot && (away == null || away !== home || !playoffs && period >= 5)) return null;
      [kind, secs] = ['Intermission', !ot ? L.period : playoffs ? L.playoffOt : L.ot];
    } else if (L.period) [kind, secs] = ['Break', fam(g.league) === 'nba' && period === 2 ? L.half : L.period];
  } else if (g.league === 'mlb' && /^(mid|middle|end)\b/i.test(st.shortDetail || '')) [kind, secs] = ['Between innings', L.inning];
  else if (L.timeout && last) {
    if (fam(g.league) === 'nba' && last.type?.text === 'Substitution') {
      let i = plays.length - 1;
      while (plays[i]?.type?.text === 'Substitution') i--;
      if (samePlayClock(last, plays[i])) last = plays[i];
    }
    if (L.twoMin && twoMinuteWarning(g, last)) { [kind, secs] = ['Two-minute warning', L.twoMin]; inferred = !isTwoMinPlay(last); }
    else if (!last.period?.number || !period || last.period.number === period) {
      secs = timeoutLength(g, plays, last, L.timeout);
      const caller = secs ? timeoutCaller(g, last)?.team?.abbreviation : '';
      if (secs) kind = caller ? `${caller} timeout` : 'Timeout';
      else if (nhlLikelyTvTimeout(g, last)) [kind, secs] = ['TV timeout', L.timeout];
    }
  }
  if (!kind) return null;
  // One two-minute warning a half: the same key before and after ESPN logs it, so the clock doesn't restart.
  // Inferred, the last play is the one before the warning, so its wallclock is too early: start from when this page saw it.
  const key = kind === 'Two-minute warning' ? `${kind}|${period}` : `${kind}|${period}|${last?.id || ''}`;
  const wall = !inferred && last?.wallclock ? Date.parse(last.wallclock) : NaN;
  // A wallclock in the future or over an hour old isn't a useful start; use when this page first saw the break.
  const now = Date.now(), seen = (view.breakSeen ||= {})[key] ||= now;
  const hasWallclock = Number.isFinite(wall) && wall <= now + 5e3 && now - wall < H;
  const start = hasWallclock ? Math.min(wall, seen) : seen;
  const timedEndPlay = hasWallclock && PERIOD_END_PLAY.test(last?.type?.text || '') &&
    (!last.period?.number || !period || Number(last.period.number) === Number(period));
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
  if (el && view.brk) el.textContent = breakText(view.brk);
}
setInterval(tickBreak, 1000);

function isCurrentGame(game){
  const r = currentRoute();
  return view === game && r.name === 'game' && r.league === game.league && r.id === game.id;
}
function footballChangeOfPossession(s){
  const last = gameFlatPlays(s).at(-1);
  const from = last?.start?.team?.id, to = last?.end?.team?.id;
  return from != null && to != null && String(from) !== String(to) ? String(to) : '';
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
  if (gameCtx().state !== 'in') game.sit = null;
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
    const receivingTeam = fam(game.league) === 'nfl' && situation?.possession && footballChangeOfPossession(game.s);
    const stalePossession = receivingTeam && receivingTeam !== String(situation.possession);
    setSitDelayed(game, !situation || stalePlay || !!stalePossession);
    if (!game.sitDelayed) {
      game.sit = situation;
      game.sitAt = at;
    }
  }
  renderGame();
}

async function showGame(league, id){
  const active = beginPageLoad();
  if (view.league !== league || view.id !== id) {
    view = { league, id, tab:null, s:null, sit:null, open:new Set(), period:'all', shotTeam:'all',
      seen:null, fresh:new Set(), fetchedAt:null, espnAt:null, failures:0, nx:null, px:null };
  }
  const game = view;
  if (document.hidden && game.s) { schedule(() => showGame(league, id), LIVE_MS); return; }
  if (!game.s) $('#app').innerHTML = `<a class="back" href="#/">← All games</a><div class="loading">Loading game…</div>`;
  try {
    const [s] = await Promise.all([gameSummary(league, id), restoreFinals()]);
    if (!active()) return;
    if (isSoccer(league)) soccerPlays(s);
    const hc = s?.header?.competitions?.[0];
    if (!Array.isArray(hc?.competitors)) throw new Error('Game data unavailable');
    rememberMatchupSeries(league, id, s.seasonseries);
    const rawState = hc.status?.type?.state || 'pre';
    const previousState = game.s?.header.competitions[0].status?.type?.state;
    const date = new Date(hc.date || 0);
    const ids = playIds(s);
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
    const g = gameCtx(), { state } = g;
    const sitKey = `${hc.status?.period ?? ''}|${scoreOf(home?.score) ?? ''}|${scoreOf(away?.score) ?? ''}`;
    const lastPlayId = ids.at(-1);
    if (state !== 'in' || game.sitKey !== sitKey) game.sit = null;
    else if (game.sit && game.lastPlayId !== lastPlayId) {
      // Position and counts can change on every play. Keep only football's scoreboard-only timeout totals.
      const { homeTimeouts, awayTimeouts } = game.sit;
      game.sit = fam(league) === 'nfl' && (homeTimeouts != null || awayTimeouts != null) ? { homeTimeouts, awayTimeouts } : null;
      setSitDelayed(game, true);
    }
    game.sitKey = sitKey;
    game.lastPlayId = lastPlayId;
    loadGameBay(game, g);
    if (!game.tab || (league === 'pwhl' && game.tab === 'preview' && previousState === 'pre' && state === 'in')) {
      game.tab = state === 'in' ? 'gamecast' : state === 'post' ? 'box' : 'preview';
    }
    renderGame();
    loadGamePlayoffRound(game, g);
    loadGameRooting(game, g);
    setUpdated(state === 'in' ? ' · live' : '');
    if (rawState === 'in') {
      schedule(() => showGame(league, id), gamePollDelay(game.brk));
      if (state === 'in' && (fam(league) === 'nfl' || league === 'mlb')) loadGameSituation(game).catch(e => console.warn(e.message));
    } else if (rawState === 'pre' && date - Date.now() < H) {
      schedule(() => showGame(league, id), 60e3);
    }
    const extraFail = e => console.warn(`Extra game data didn't load: ${e.message}`);
    if (league === 'nhl') loadNhlExtra(g, state).catch(extraFail);
    else if (league === 'pwhl') loadPwhlDetails(game, g);
    else if (pxFamily(league)) pxLoad(g).catch(extraFail); // season stats and game logs: streaks on every tab, and the preview
    if ((fam(league) === 'nfl' || fam(league) === 'nba' || league === 'mlb') && state !== 'pre') fbLoadInsights(g).catch(extraFail); // players' earlier games, for the insights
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
  const regional = state !== 'post' && league === 'nfl' && bay.bay?.regional;
  const broadcast = regional ? `${date.toISOString()}|${bay.bay.net}` : null;
  game.bay = game.regionalBay?.broadcast === broadcast ? game.regionalBay.result : bay.bay;
  if (!showBayTV || !regional) return;
  refineBay([bay]).then(() => {
    if (!isCurrentGame(game) || game.s !== s) return;
    game.regionalBay = { broadcast, result:bay.bay };
    game.bay = bay.bay;
    renderGame();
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

function gameCtx(){
  const s = view.league === 'pwhl' ? pwhlGameData(view.s, view.pwhl) : view.s, comp = s.header.competitions[0];
  const cs = comp.competitors || [];
  let home = cs.find(c => c.homeAway === 'home') || cs[0];
  let away = cs.find(c => c.homeAway === 'away') || cs[1];
  const final = confirmedFinals.get(gameKey(view.league, view.id))?.result;
  // a game ESPN hasn't made official yet but that's over shows as final (see decidedFinal)
  const done = !final && decidedFinal(view.league, comp.status, away?.score, home?.score, s.header?.season?.type);
  const st = final?.status || (done ? { ...(comp.status?.type || {}), state:'post', completed:true, name:'STATUS_FINAL', shortDetail:done, detail:done, description:'Final' } : comp.status?.type || {});
  // ESPN may not have marked the winner yet: the higher score wins (a tie stays a tie)
  if (final) {
    home = { ...home, ...final.home };
    away = { ...away, ...final.away };
  } else if (done) [home, away] = withWinners(home, away);
  const { ac, hc } = teamColors(away?.team, home?.team);
  const rooting = localBias && view.rooting?.region === fanRegionId() ? view.rooting.items : [];
  const playoff = mergePlayoffs(playoffDetails.get(gameKey(view.league, view.id))?.value, view.playoff);
  const officialFinal = !!final || isConfirmedFinal(comp.status?.type, home, away);
  return { s, comp, home, away, st, state:st.state || 'pre', league:view.league, id:view.id, ac, hc, rooting, playoff,
    officialFinal, hockeyPlays:view.league === 'pwhl' ? pwhlModelPlays(view.s, view.pwhl) : null, byId: id => (String(home?.team?.id) === String(id) ? home : String(away?.team?.id) === String(id) ? away : null) };
}

/* Stat definitions, at the very bottom of every game page, for the abbreviations and derived stats this app shows */
const GLOSSARY = {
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
  const list = GLOSSARY[g.league] || GLOSSARY[fam(g.league)] || [];
  if (!list.length) return '';
  return `<div class="glossary"><h4>Stat definitions</h4><dl>${list.map(([k, d]) => `<dt>${esc(k)}</dt><dd>${esc(d)}</dd>`).join('')}</dl></div>`;
}
function renderGame(){
  if (!view.s || !isCurrentGame(view)) return;
  const g = gameCtx();
  const tabs = tabList(g);
  if (!tabs.some(t => t.key === view.tab)) view.tab = tabs[0].key;
  document.title = `${g.away?.team?.abbreviation} ${g.away?.score ?? ''} – ${g.home?.team?.abbreviation} ${g.home?.score ?? ''} · ${APP_NAME}`;
  const panel = tabs.find(t => t.key === view.tab).render(g);
  const html = `${backLink(undefined, Object.fromEntries([g.away, g.home].filter(x => x?.team).map(x => [x.team.id, x.team.displayName])))}
    ${hero(g)}
    ${renderGameRooting(g)}
    <div class="tabs" role="tablist">${tabs.map(t => `<button class="tab" role="tab" data-tab="${t.key}" aria-selected="${t.key===view.tab}">${esc(t.label)}</button>`).join('')}</div>
    <div class="panel" role="tabpanel">${panel}${pwhlSource(g)}</div>${statGlossary(g)}`;
  if (view.html !== html || !$('#app .score-hero')) {
    $('#app').innerHTML = html;
    view.html = html;
    linkPlayerNames($('#app .panel'), g.league, playerNameIndex(view));
    wireGame();
  }
  tickLive();
  tickBreak();
}

function tabList(g){
  const box = { key:'box', label:isSoccer(g.league) ? 'Lineups' : 'Box Score', render:renderBox };
  const team = { key:'team', label:'Team Stats', render:renderTeamStats };
  const plays = { key:'plays', label:'Play-by-Play', render:renderPlays };
  const summary = { key:'summary', label:'Summary', render:renderSummary };
  const pregame = { key:'preview', label:'Pregame', render:renderPreview }; // injuries, scratches, leaders and streaks going in
  if (g.state === 'in') return [{ key:'gamecast', label:'Gamecast', render:renderGamecast }, box, team, plays, pregame];
  if (g.state === 'post') return [box, team, summary, plays, pregame];
  return [{ key:'preview', label:'Preview', render:renderPreview }];
}

function breakClock(g){
  view.brk = breakInfo(g);
  if (!view.brk) return '';
  const label = /timeout$|warning$/i.test(view.brk.kind) || view.brk.kind === 'Between innings' ? `${view.brk.kind} · ` : '';
  return `<div class="brk" title="Estimated from a typical ${esc(view.brk.kind.toLowerCase())} length">${esc(label)}<span id="breakclock" class="num"></span></div>`; // filled in by tickBreak, so the page markup stays the same each second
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
  if (fam(g.league) === 'nfl') {
    const n = view.sit?.[side + 'Timeouts'];
    return n == null || n < 0 ? null : { left:Math.min(n, 3), max:3 };
  }
  const plays = g.s?.plays || [];
  if (fam(g.league) === 'nba') {
    // NBA: 7 a game, at most 4 in the 4th quarter; WNBA: 5 a game. Each overtime: 2 more; unused ones don't carry over.
    const mine = plays.filter(p => /^(full |20 sec\.? |short )?timeout$/i.test(p.type?.text || '') && String(p.team?.id) === String(c.team?.id));
    const used = f => mine.filter(p => f(Number(p.period?.number) || 0)).length;
    if (per > 4) return { left:Math.max(0, 2 - used(n => n === per)), max:2 };
    const max = g.league === 'wnba' ? 5 : 7;
    let left = Math.max(0, max - used(n => n <= 4));
    if (per === 4 && g.league === 'nba') left = Math.min(left, Math.max(0, 4 - used(n => n === 4)));
    return { left, max };
  }
  if (g.league === 'nhl') { // one a game; ESPN logs it as a stoppage: "Timeout - Home"
    const re = new RegExp(`^timeout\\s*-\\s*(${side === 'away' ? 'away|visitor' : 'home'})$`, 'i'); // ESPN writes the away side as Away or Visitor
    return { left:plays.some(p => re.test(String(p.text || '').trim())) ? 0 : 1, max:1 };
  }
  return null;
}
// Timeouts left as numbers in the middle of the header, under the clock: away (left) · TOL · home (right), like the teams
// Hockey shots on goal the same way, under the clock (and under TOL): away · SOG · home
function sogMid(g){
  if (!isHockey(g.league) || g.state === 'pre') return '';
  const n = c => (orderedTeams(g).find(t => String(t?.team?.id) === String(c?.team?.id))?.statistics || []).find(s => s.name === 'shotsTotal')?.displayValue
    ?? (g.league === 'nhl' ? nhlShotsByPeriod(g)?.[c === g.away ? 'away' : 'home'].total : null);
  const a = n(g.away), h = n(g.home);
  if (a == null || h == null) return '';
  const label = `Shots on goal: ${g.away?.team?.abbreviation} ${a}, ${g.home?.team?.abbreviation} ${h}`;
  return `<div class="tol sog" title="${esc(label)}" aria-label="${esc(label)}"><b class="num">${esc(a)}</b><span>SOG</span><b class="num">${esc(h)}</b></div>`;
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
  const name = g.league === 'college-football' ? c.team?.location || c.team?.shortDisplayName : c.team?.name || c.team?.shortDisplayName;
  const bits = Array.from({ length:14 }, (_, i) => `<i style="--x:${(i * 37) % 100}%;--d:${(i % 5) * .12}s;--r:${(i * 53) % 360}deg"></i>`).join('');
  return `<div class="winbanner" style="--tc:${color}"><span class="confetti" aria-hidden="true">${bits}</span>${esc(name)} win!</div>`;
}
function hero(g){
  const { comp, home, away, state } = g;
  const st = g.st || comp.status?.type || {}; // the normalized status: a decided game reads Final (see decidedFinal)
  const possession = state === 'in' && fam(g.league) === 'nfl' &&
    (view.sit?.possession || footballChangeOfPossession(g.s) || [home, away].find(c => c?.possession)?.team?.id);
  const t = (c) => {
    if (!c) return '<div></div>';
    const cls = state === 'post' ? (c.winner ? 'win' : 'lose') : '';
    const rec = recOf(c);
    const poss = possession && String(possession) === String(c.team?.id);
    // College teams by school ("Stanford", not "Stanford Cardinal"); record and rank on one line
    const name = g.league === 'college-football' ? c.team?.location || c.team?.shortDisplayName : c.team?.shortDisplayName || c.team?.displayName;
    // Pro teams: city over mascot ("San Jose" / "Sharks"), so both sides take the same two lines
    const twoLine = !isSoccer(g.league) && g.league !== 'college-football' && c.team?.location && c.team?.name;
    const nameHtml = twoLine ? `${esc(c.team.location)}<br>${esc(c.team.name)}` : esc(name);
    const sub = [rec, divRank(c.team?.id)].filter(Boolean).join(' · ');
    return `<div class="hteam ${cls}">${teamLink(g.league, c.team, img(logoOf(c.team), '', c.team?.abbreviation))}
      <div class="tn">${teamLink(g.league, c.team, nameHtml)}${poss ? `<span class="pball" title="Has the ball" aria-label="Has the ball">${FOOTBALL_ICON}</span>` : ''}</div>${sub ? `<div class="tr">${esc(sub)}</div>` : ''}
      ${state !== 'pre' ? `<div class="ts num">${esc(scoreOf(c.score) ?? 0)}</div>` : ''}</div>`;
  };
  const date = new Date(comp.date);
  const intermission = isHockey(g.league) && state === 'in' ? nhlIntermissionLabel(g) : '';
  const mid = state === 'pre'
    ? `<div class="st">${esc(fmtTime(date))}</div><div>${esc(fmtDay(date))}</div>`
    : state === 'in' ? `${liveStatus(intermission || st.shortDetail || st.detail)}${breakClock(g)}${g.league === 'nhl' ? nhlPPBadge(g) + nhlEmptyNetBadge(g) : ''}${tolMid(g)}${sogMid(g)}` : `<div class="st">${esc(st.detail || 'Final')}</div><div>${esc(fmtDay(date))}</div>${sogMid(g)}`;
  const venue = view.s.gameInfo?.venue?.fullName;
  const bc = bcOf(comp), watch = g.league === 'pwhl' && showBayTV && state !== 'post'
    ? '<div class="baynote"><a class="plink" href="https://www.thepwhl.com/en/where-to-watch">PWHL broadcast listings</a></div>' : '';
  const footer = [esc([venue, bc].filter(Boolean).join(' · ')),
    bayPill(view.bay) + regionMatchup(g.league, away?.team?.id, home?.team?.id)].filter(Boolean).join('<br>');
  return `<div class="score-hero">${playoffLabel(g)}<div class="hero-grid">${t(away)}<div class="hmid">${mid}</div>${t(home)}</div>${winBanner(g)}
    ${linescore(g)}
    ${state === 'in' ? `<div class="livebar" id="livebar" role="status" aria-live="off"></div>` : ''}
    <div class="hero-foot">${footer}${watch}
      ${showBayTV && view.bay?.why ? `<div class="baynote">${esc(view.bay.why)}${view.bay.regional ? ` <a href="https://506sports.com/nfl.php" target="_blank" rel="noopener">See this week's coverage maps</a>` : ''}</div>` : ''}</div></div>`;
}

// "5th in Pacific": from the division table ESPN includes with each game summary (listed in standings order).
function divRank(teamId){
  for (const gr of view.s?.standings?.groups || []) {
    const es = gr.standings?.entries || [], i = es.findIndex(e => String(e.id) === String(teamId));
    if (i >= 0 && view.league === 'pwhl' && !es[i].stats?.some(s => s.name === 'gamesPlayed' && s.value > 0)) continue;
    if (i >= 0) return `${ordinal(i + 1)} in ${shortGroup(String(gr.header || '').replace(/^\d{4}(-\d{2,4})?\s+/, '').replace(/\s+Standings$/i, ''))}`;
  }
  return '';
}
function linescore(g){
  const { home, away, league, state } = g;
  if (state === 'pre' || !home || !away) return '';
  const n = Math.max(home.linescores?.length || 0, away.linescores?.length || 0);
  if (!n) return '';
  const regs = league === 'mlb' ? 9 : isHockey(league) ? 3 : isSoccer(league) ? 2 : 4;
  // every regulation period, blank until played
  const cols = Array.from({ length:Math.max(n, regs) }, (_, i) => isHockey(league) && i >= regs ? nhlPerLabel(i + 1)
    : isSoccer(league) && i >= regs ? (i === 2 ? 'ET1' : i === 3 ? 'ET2' : 'PK')
    : i < regs ? String(i+1) : (league === 'mlb' ? String(i+1) : (i === regs ? 'OT' : `${i-regs+1}OT`)));
  const mlbExtra = league === 'mlb';
  const teamHits = c => {
    const t = (view.s.boxscore?.teams || []).find(x => String(x.team?.id) === String(c.team?.id));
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

function wireGame(){
  const game = view;
  $('#app').querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
    game.fresh.clear(); game.tab = b.dataset.tab; renderGame();
    // Load preview details when the Pregame tab first opens.
    if (game.tab !== 'preview' || !game.s) return;
    if (game.league === 'nhl') loadNhlLeaderRanks(gameCtx()).catch(e => console.warn(e.message));
    else if (pxFamily(game.league)) pxLoad(gameCtx()).catch(e => console.warn(e.message));
  });
  $('#app').querySelectorAll('details[data-id]').forEach(d => d.addEventListener('toggle', () => {
    const id = d.dataset.id;
    if (d.open) { game.open.add(id); game.open.delete('closed-' + id); } else { game.open.delete(id); game.open.add('closed-' + id); }
  }));
  $('#app').querySelectorAll('[data-period]').forEach(b => b.onclick = () => { game.fresh.clear(); game.period = b.dataset.period; renderGame(); });
  $('#app').querySelectorAll('[data-soccer-show]').forEach(b => b.onclick = () => { game.fresh.clear(); game.soccerShow = b.dataset.soccerShow; renderGame(); });
  $('#app').querySelectorAll('[data-shot]').forEach(b => b.onclick = () => { game.fresh.clear(); game.shotTeam = b.dataset.shot; renderGame(); });
}
