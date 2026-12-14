/* ---------- Normalize ESPN events (schedule + scoreboard shapes) ---------- */
function logoOf(tm){ return safeUrl(tm?.logo || tm?.logos?.[0]?.href || ''); }
function scoreOf(s){ return s == null ? null : (typeof s === 'object' ? (s.displayValue ?? s.value) : s); }
function periodNumber(value){
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
// ESPN sometimes leaves a period break marked in progress and puts the break in the status text.
function endedNumberedPeriod(status){
  return status?.name === 'STATUS_END_PERIOD' || status?.name === 'STATUS_IN_PROGRESS' &&
    /^end of \d/i.test(status.shortDetail || status.detail || '');
}
const PERIOD_END_PLAY = /^(?:end (?:of )?(?:(?:\d+(?:st|nd|rd|th)|first|second) )?(?:period|quarter|half)|(?:period|quarter|half) end|half[- ]?time)$/i;
function recOf(x){
  const r = x.records || x.record;
  if (Array.isArray(r) && r.length) { const t = r.find(z => z.type === 'total') || r[0]; return t.summary || t.displayValue || ''; }
  return '';
}
function bcOf(c){
  const out = [];
  for (const b of c.broadcasts || []) {
    if (b.media?.shortName) out.push(b.media.shortName);
    else if (Array.isArray(b.names)) out.push(...b.names);
  }
  return [...new Set(out)].join(', ');
}
function side(x){
  if (!x) return { abbr:'TBD', name:'TBD', short:'TBD', logo:'', score:null, winner:false, record:'' };
  return { id:x.team?.id, abbr:x.team?.abbreviation, name:x.team?.displayName, short:x.team?.shortDisplayName || x.team?.name,
           logo:logoOf(x.team), score:scoreOf(x.score), winner:!!x.winner, record:recOf(x) };
}
/* ESPN keeps a game "in progress" for a minute or two after it ends, until the result is official, describing it as
   "End of 4th". If a period that can end the game is over and it isn't tied, the game is over: no break clock, no
   timeouts, it's final. Returns 'Final', 'Final/OT' (and so on), or '' while the game is really still going. */
function decidedFinal(league, status, awayScore, homeScore, seasonType){
  const t = status?.type || {}, detail = t.shortDetail || t.detail || '', period = Number(status?.period) || 0;
  if (t.state !== 'in') return '';
  const a = Number(scoreOf(awayScore)), h = Number(scoreOf(homeScore));
  if (!isFinite(a) || !isFinite(h)) return '';
  const ended = t.name === 'STATUS_END_PERIOD' || /^end\b/i.test(detail);
  const fin = reg => period > reg ? (period - reg > 1 && league !== 'nhl' ? `Final/${period - reg}OT` : league === 'nhl' && period >= 5 && seasonType !== 3 ? 'Final/SO' : 'Final/OT') : 'Final';
  if (fam(league) === 'nba' || fam(league) === 'nfl') {
    if (!ended || period < 4) return '';
    if (a !== h) return fin(4);
    return league === 'nfl' && period >= 5 && seasonType !== 3 ? 'Final/OT' : ''; // an NFL regular-season overtime can end tied
  }
  if (league === 'nhl') {
    if (!ended || period < 3) return '';
    return a !== h || (period >= 5 && seasonType !== 3) ? fin(3) : '';
  }
  if (league === 'mlb') {
    const inning = Number(detail.match(/(\d+)(?:st|nd|rd|th)/)?.[1]) || period;
    if (inning < 9 || a === h) return '';
    if (/^end\b/i.test(detail)) return inning > 9 ? `Final/${inning}` : 'Final';
    if (/^mid/i.test(detail) && h > a) return inning > 9 ? `Final/${inning}` : 'Final';
  }
  return '';
}
// Competitors with winner flags from the score, for a game decidedFinal promoted to final
function withWinners(home, away){
  const h = Number(scoreOf(home?.score)), a = Number(scoreOf(away?.score));
  if (!home || !away || !isFinite(h) || !isFinite(a) || h === a) return [home, away];
  return [{ ...home, winner:h > a }, { ...away, winner:a > h }];
}
const MLB_ROUNDS = { ALWC:'AL Wild Card Series', NLWC:'NL Wild Card Series', ALDS:'AL Division Series',
  NLDS:'NL Division Series', ALCS:'AL Championship Series', NLCS:'NL Championship Series', WS:'World Series' };
const postseasonLabel = /\b(?:playoffs?|post[\s-]?season|cup final|mls cup|play[\s-]?in)\b/i;
const seriesStatus = /\bseries\b.*\d+\s*[-–]\s*\d+/i;
function playoffRound(value){
  let name = String(value || '').trim().replace(/^\d{4}\s+[^,]+,\s*/, '').replace(/^MLS,\s*/i, '');
  if (/^[\w-]+$/.test(name) && name.includes('-')) name = name.replace(/---+/g, ' - ').replace(/(\w)-(?=\w)/g, '$1 ').replace(/\b\w/g, c => c.toUpperCase());
  name = name.replace(/\b(?:Playoffs?|Post[\s-]?season)\s*[-–:]\s*/i, '').replace(/\s+-\s+/, ' ').trim();
  if (!name || /^(?:playoffs?|post[\s-]?season)(?: series)?$|^(?:\d{4} )?(?:MLS|NWSL)$|^(?:Current Series|Regular Season|Preseason)$/i.test(name) || seriesStatus.test(name)) return '';
  return MLB_ROUNDS[name.toUpperCase()] || name.replace(/^Mls\b/i, 'MLS').replace(/^Nwsl\b/i, 'NWSL')
    .replace(/\b(?:1st Round|Round One)\b/i, 'First Round').replace(/\s+Presented by .+$/i, '');
}
const playoffTeamId = side => String(side?.team?.id ?? side?.id ?? '');
const playoffWinCount = record => record ? Object.values(record).reduce((a, b) => a + b, 0) : null;
function playoffWinner(sides){
  const winners = sides.filter(side => side?.winner === true);
  if (winners.length === 1) return playoffTeamId(winners[0]);
  const [a, b] = sides.map(side => num(scoreOf(side?.score)));
  return a != null && b != null && a !== b ? playoffTeamId(sides[a > b ? 0 : 1]) : '';
}
function playoffWins(series, status, sides){
  const ids = sides.map(playoffTeamId);
  if (ids.length !== 2 || !ids[0] || !ids[1] || ids[0] === ids[1]) return null;
  const wins = ids.map(id => series?.competitors?.find(team => String(team.id) === id)?.wins);
  if (wins.every(n => Number.isInteger(n) && n >= 0)) return Object.fromEntries(ids.map((id, i) => [id, wins[i]]));
  const match = status?.match(/^(?:(.*?) (?:leads?|wins?|won) series|series (?:is )?tied)\s+(\d+)\s*[-–]\s*(\d+)/i);
  if (!match) return null;
  const [, leader, a, b] = match;
  const team = leader && sides.find(side =>
    [side.team?.abbreviation, side.team?.displayName, side.team?.shortDisplayName, side.team?.name].some(name => name?.toLowerCase() === leader.toLowerCase()));
  if (leader && !team) return null;
  const first = team ? playoffTeamId(team) : ids[0];
  return { [first]:Number(a), [ids.find(id => id !== first)]:Number(b) };
}
function playoffWinsBefore(series, game, history, sides){
  const ids = sides.map(playoffTeamId);
  if (!game || ids.length !== 2 || !ids[0] || !ids[1] || ids[0] === ids[1]) return null;
  const record = Object.fromEntries(ids.map(id => [id, 0]));
  const prior = (series?.events || []).slice(0, game - 1);
  if (prior.length !== game - 1) return null;
  for (const { id } of prior) {
    const event = history.find(e => String(e.id) === String(id) && e.statusType?.completed && e.statusType.state === 'post');
    if (!event) return null;
    const winner = playoffWinner(event.competitors || []);
    if (!Object.hasOwn(record, winner)) return null;
    record[winner]++;
  }
  return record;
}
function playoffOf(e, forced = false, history = []){
  if (e?.playoff) return e.playoff;
  const c = e?.competitions?.[0] || {};
  const notes = (c.notes || []).map(n => n.headline || n.text || '');
  const id = String(e?.id ?? c.id ?? '');
  const series = (Array.isArray(c.series) ? c.series : [c.series]).find(s =>
    s && (s.type === 'playoff' || /^playoff series$/i.test(s.title || ''))
    && (!s.events?.length || s.events.some(event => String(event.id) === id)));
  const season = [e?.seasonType?.name, e?.season?.name, e?.season?.slug];
  const stageNote = notes.find(n => postseasonLabel.test(n) || /\b(?:CFP|Super Bowl|World Series|Championship|Semifinals?|Quarterfinals?|Bowl)\b/i.test(n));
  const type = Number(e?.seasonType?.type ?? e?.season?.type);
  const postseason = forced || type === 3 || series || season.some(s => postseasonLabel.test(s || ''));
  if (!postseason && (!stageNote || [1, 2].includes(type) || season.some(s => /regular[- ]season/i.test(s || '')))) return null;
  const gameNote = notes.map(n => n.match(/^(.*?)\s*\bGame\s+(\d+)\b/i)).find(Boolean);
  const seriesIndex = series?.events?.findIndex(event => String(event.id) === id) ?? -1;
  const game = Number(gameNote?.[2]) || (seriesIndex >= 0 ? seriesIndex + 1 : null);
  const round = [gameNote?.[1].replace(/[-–·:]\s*$/, ''), series?.description, ...season, c.altGameNote, stageNote, c.type?.text]
    .map(playoffRound).find(Boolean);
  const note = series?.summary || notes.find(n => seriesStatus.test(n));
  const sides = c.competitors || [], wins = playoffWins(series, note, sides);
  const before = playoffWinsBefore(series, game, history, sides) || (playoffWinCount(wins) === game - 1 ? wins : null);
  const state = (c.status || e?.status)?.type;
  return { round, game, multiple:!!game || !!note || Number(series?.totalCompetitions) > 1,
    bestOf:Number(series?.totalCompetitions) || null, wins, before,
    reportedFinal:state ? state.state === 'post' && state.completed === true : null,
    status:note ? note.replace(/^\w/, c => c.toUpperCase()).replace(/(\d)\s*-\s*(\d)/g, '$1–$2') : '' };
}
function summaryPlayoff(s){
  const series = Array.isArray(s.seasonseries) ? s.seasonseries : [];
  return playoffOf(s.header, false, series.flatMap(item => item.events || []));
}
function mergePlayoffs(base, preferred){
  if (!base || !preferred) return preferred || base;
  const report = preferred.status || preferred.wins ? preferred : base;
  return { round:preferred.round || base.round, game:preferred.game || base.game,
    multiple:preferred.multiple || base.multiple, bestOf:preferred.bestOf || base.bestOf,
    before:preferred.before || base.before, status:report.status, wins:report.wins, reportedFinal:report.reportedFinal };
}
function playoffSeriesStatus(g, p){
  if (!p?.multiple) return '';
  const final = g.officialFinal === true, sides = [g.away, g.home].filter(Boolean);
  if (!p.game) return g.state === 'pre' && p.reportedFinal === false ? p.status : '';
  const through = p.game - (final ? 0 : 1), count = playoffWinCount(p.wins);
  const before = p.before || (count === p.game - 1 ? p.wins : null);
  const winner = final && playoffWinner(sides);
  // A live score never counts. Once official, include the game exactly once even if the series feed lags.
  const updated = winner && before && Object.hasOwn(before, winner) ? { ...before, [winner]:before[winner] + 1 } : null;
  const record = final ? updated || (count === through ? p.wins : null) : before;
  if (!record) return '';
  const ordered = Object.entries(record).sort((a, b) => b[1] - a[1]);
  const [[id, high], [, low]] = ordered;
  const score = high + '–' + low;
  if (high === low) return 'Series tied ' + score;
  const side = sides.find(side => playoffTeamId(side) === id);
  const name = side?.team?.abbreviation || side?.abbr || side?.team?.shortDisplayName || side?.short;
  const confirmedSeriesWin = final && (p.bestOf > 1 && high > p.bestOf / 2 ||
    p.wins && p.wins[id] === high && count === through && /\b(?:wins?|won) series\b/i.test(p.status || ''));
  return name ? name + (confirmedSeriesWin ? ' wins series ' : ' leads series ') + score : '';
}
function playoffLabel(g){
  const p = mergePlayoffs(playoffDetails.get(gameKey(g.league, g.id))?.value, g.playoff);
  if (!p) return '';
  const label = g.league === 'college-football' && !/\bCFP\b|College Football Playoff/i.test(p.round || '') ? 'Postseason' : 'Playoffs';
  return '<span class="playoff-meta"><b>' + label + '</b>' +
    [p.round, p.game && 'Game ' + p.game, playoffSeriesStatus(g, p)].filter(Boolean).map(text => ' ·&nbsp;' + esc(text)).join('') + '</span>';
}
function norm(e, t, postseason = false){
  const c = e.competitions?.[0] || {};
  const st = (c.status || e.status || {}).type || {};
  const comps = c.competitors || [];
  let hc = comps.find(x => x.homeAway==='home'), ac = comps.find(x => x.homeAway==='away');
  const done = decidedFinal(t.league, c.status || e.status, ac?.score, hc?.score, e.seasonType?.type ?? e.season?.type);
  if (done) [hc, ac] = withWinners(hc, ac);
  const g = {
    id:e.id, team:t, league:t.league, date:new Date(e.date), state:done ? 'post' : st.state || 'pre', completed:!!st.completed || !!done,
    season:e.season?.year, seasonType:e.seasonType?.type ?? e.season?.type, officialFinal:isConfirmedFinal(st, hc, ac),
    detail:done || st.shortDetail || st.detail || '', home:side(hc), away:side(ac), broadcast:bcOf(c), venue:c.venue?.fullName || '',
  };
  g.playoff = playoffOf(e, postseason);
  g.postseason = !!g.playoff;
  g.bay = bayArea(g.league, g.date, bcList(c), g.home, g.away);
  return g;
}
