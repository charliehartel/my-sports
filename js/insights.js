/* ---------- In-game insights, every sport: the three that stand out most ----------
   Each candidate has a score, a topic ("who"), a team and a performance direction. The box shows the top three eligible
   items, one per topic. Player items compare this
   game with his earlier games this season (ESPN game logs, which don't include this game). */
function insightsBox(g, found, sub = 'this game against the season so far'){
  let eligible = found.filter(Boolean);
  const homeId = g.home?.team?.id, awayId = g.away?.team?.id;
  const root = rootingSide(g.rooting)?.id;
  const homeMine = isMine(g.league, homeId) || root != null && String(homeId) === String(root);
  const awayMine = isMine(g.league, awayId) || root != null && String(awayId) === String(root);
  if (homeId != null && awayId != null && homeMine !== awayMine) {
    const mine = String(homeMine ? homeId : awayId), opponent = String(homeMine ? awayId : homeId);
    eligible = eligible.filter(f => typeof f.positive === 'boolean' && String(f.teamId) === (f.positive ? mine : opponent));
  }
  const seen = new Set(), top = eligible.sort((a, b) => b.score - a.score).filter(f => !seen.has(f.who) && seen.add(f.who)).slice(0, 3);
  return top.length ? `<div class="box"><h3>In-game insights <span class="sub">${esc(sub)}</span></h3><ul class="pvl">${top.map(f => `<li>${esc(f.text)}</li>`).join('')}</ul></div>` : '';
}
// Players whose game logs the insights need, by sport
function insightPlayers(g){
  if (fam(g.league) === 'nfl') return fbInsightPlayers(g);
  if (fam(g.league) === 'nba') return ballInsightRows(g).filter(r => r.value >= r.min * .75).map(r => r.id);
  if (g.league === 'mlb') return baseInsightRows(g).filter(r => r.value >= r.min).map(r => r.id);
  return [];
}
// A player's number tonight against his season: a season high, or well above his average (min: the floor to mention)
function vsSeason(r, log, key, one, many){
  if (!log?.length || !(key in log[0].st)) return null;
  const n = log.length, vals = log.map(e => PX_N(e, key)), best = Math.max(...vals), avg = vals.reduce((a, b) => a + b, 0) / n;
  const unit = c => `${c} ${c === 1 ? one : many}`;
  if (r.value < r.min) return null;
  const subject = { who:r.id, teamId:r.teamId, positive:true };
  if (n >= 5 && r.value > best) return { ...subject, score:2 + r.value / Math.max(best, 1), text:`${r.name} (${r.team}) has ${unit(r.value)}, his most this season (previous best: ${best}).` };
  if (n >= 3 && avg > 0 && r.value >= 1.7 * avg) return { ...subject, score:r.value / avg, text:`${r.name} (${r.team}) has ${unit(r.value)}, well above his ${avg >= 10 ? Math.round(avg) : avg.toFixed(1)} per game.` };
  return null;
}
const teamStatsOf = (g, t) => Object.fromEntries((t?.statistics || []).map(x => [x.name, x.displayValue]));

/* ---------- Runs and droughts, for games in progress ----------
   Scoring events come from the running score on each play: [{ team, pts, i }] in game order, i the play's index. */
function scoreEvents(plays, awayId, homeId){
  const out = [];
  let a = 0, h = 0;
  plays.forEach((p, i) => {
    const na = Number(p.awayScore ?? p.score?.away), nh = Number(p.homeScore ?? p.score?.home);
    if (!Number.isFinite(na) || !Number.isFinite(nh)) return;
    if (na > a) out.push({ team:String(awayId), pts:na - a, i });
    if (nh > h) out.push({ team:String(homeId), pts:nh - h, i });
    a = Math.max(a, na); h = Math.max(h, nh);
  });
  return out;
}
/* The run going on now: the longest stretch up to the latest score in which one team outscored the other by at least
   `margin` with the other held to a third as much or less ("18–4"), starting on one of its own scores. */
function currentRun(events, margin){
  let best = null;
  for (const team of new Set(events.map(e => e.team))) {
    let mine = 0, theirs = 0;
    for (let k = events.length - 1; k >= 0; k--) {
      const e = events[k];
      if (e.team === team) mine += e.pts; else theirs += e.pts;
      if (e.team === team && mine - theirs >= margin && theirs * 3 <= mine && (!best || mine > best.mine)) best = { team, mine, theirs, from:e };
    }
  }
  return best;
}
// Basketball game time in minutes from the start: 12-minute quarters (10 in the WNBA), 5-minute overtimes; the clock
// counts down ("6:01", "45.2")
function ballElapsed(league, p){
  const q = league === 'wnba' ? 10 : 12, n = Math.max(1, Math.floor(Number(p?.period?.number)) || 1), len = n <= 4 ? q : 5;
  const clock = String(p?.clock?.displayValue ?? '');
  const [m, s] = clock.includes(':') ? clock.split(':').map(Number) : [0, Number(clock) || 0];
  return (n <= 4 ? (n - 1) * q : 4 * q + (n - 5) * 5) + len - ((m || 0) + (s || 0) / 60);
}
const ballPeriodName = n => n <= 4 ? `the ${ordinal(n)}` : n === 5 ? 'overtime' : `${ordinal(n - 4)} overtime`;
const fmtGap = mins => { const secs = Math.round(mins * 60); return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`; };
function ballRuns(g){
  if (g.state !== 'in') return [];
  const plays = g.s.plays || [], awayId = g.away?.team?.id, homeId = g.home?.team?.id;
  if (!plays.length || awayId == null || homeId == null) return [];
  const ab = id => g.byId(id)?.team?.abbreviation || '', found = [];
  const events = scoreEvents(plays, awayId, homeId);
  const run = currentRun(events, 10);
  if (run) {
    // the clock where the run began; under a minute ESPN shows tenths ("28.1"), read here as 0:28
    const p = plays[run.from.i], raw = String(p.clock?.displayValue || ''), clock = raw && !raw.includes(':') ? `0:${String(Math.floor(Number(raw) || 0)).padStart(2, '0')}` : raw;
    const since = clock ? ` since ${clock} in ${ballPeriodName(Number(p.period?.number) || 1)}` : '';
    found.push({ who:'run', teamId:run.team, positive:true, score:3.5 + (run.mine - run.theirs - 10) / 3 + (run.theirs ? 0 : 1),
      text:`${ab(run.team)} is on a ${run.mine}–${run.theirs} run${since}.` });
  }
  // droughts: time since a team's last points, or its last field goal (a single score worth 2 or 3)
  const now = ballElapsed(g.league, plays.at(-1));
  if (events.length) for (const id of [String(awayId), String(homeId)]) {
    const mine = events.filter(e => e.team === id), last = mine.at(-1), lastFg = mine.filter(e => e.pts >= 2).at(-1);
    const gap = now - (last ? ballElapsed(g.league, plays[last.i]) : 0), fgGap = now - (lastFg ? ballElapsed(g.league, plays[lastFg.i]) : 0);
    if (gap >= 3) found.push({ who:'dry' + id, teamId:id, positive:false, score:3 + (gap - 3), text:`${ab(id)} hasn't scored in ${fmtGap(gap)}.` });
    else if (fgGap >= 4) found.push({ who:'dry' + id, teamId:id, positive:false, score:2.5 + (fgGap - 4) / 2,
      text:`${ab(id)} has gone ${fmtGap(fgGap)} without a field goal (free throws only).` });
  }
  return found;
}
// Football: points in a row, from the scoring plays
function fbRuns(g){
  if (g.state !== 'in') return [];
  const awayId = g.away?.team?.id, homeId = g.home?.team?.id;
  const events = scoreEvents(g.s.scoringPlays || [], awayId, homeId), last = events.at(-1);
  if (!last) return [];
  let pts = 0, n = 0;
  for (let k = events.length - 1; k >= 0 && events[k].team === last.team; k--) { pts += events[k].pts; n++; }
  if (pts < 14 || n < 2) return [];
  return [{ who:'run', teamId:last.team, positive:true, score:3.5 + (pts - 14) / 7,
    text:`${g.byId(last.team)?.team?.abbreviation || ''} has scored ${pts} straight points.` }];
}

/* Basketball: points, rebounds, assists, threes, blocks and steals against the season; a triple-double; shooting,
   turnovers and rebounding from the team box score. */
const BALL_INS = [['points', 'points', 'point', 'points', 20], ['rebounds', 'totalRebounds', 'rebound', 'rebounds', 10], ['assists', 'assists', 'assist', 'assists', 8],
  ['threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'three', 'threes', 4],
  ['blocks', 'blocks', 'block', 'blocks', 4], ['steals', 'steals', 'steal', 'steals', 4]];
function ballInsightRows(g){
  const rows = [];
  for (const t of g.s.boxscore?.players || []) for (const cat of t.statistics || []) {
    const keys = cat.keys || [];
    for (const a of cat.athletes || []) {
      if (!a.athlete?.id || a.didNotPlay) continue;
      const val = k => { const i = keys.indexOf(k); return i < 0 ? 0 : parseFloat(String(a.stats?.[i] ?? '').split('-')[0]) || 0; };
      for (const [box, log, one, many, min] of BALL_INS) {
        const v = val(box);
        if (v > 0) rows.push({ id:String(a.athlete.id), name:a.athlete.displayName, team:t.team?.abbreviation, teamId:t.team?.id, box, log, one, many, min, value:v,
          triple:['points', 'rebounds', 'assists', 'steals', 'blocks'].filter(k => val(k) >= 10).length >= 3 });
      }
    }
  }
  return rows;
}
function ballInsights(g){
  if (g.state === 'pre') return '';
  const found = ballRuns(g), logs = view.fbi?.logs || {};
  for (const r of ballInsightRows(g)) {
    if (r.triple && r.box === 'points') found.push({ who:r.id, teamId:r.teamId, positive:true, score:6, text:`${r.name} (${r.team}) has a triple-double.` });
    found.push(vsSeason(r, logs[r.id], r.log, r.one, r.many));
  }
  const [A, H] = orderedTeams(g);
  if (A && H) {
    const sa = teamStatsOf(g, A), sh = teamStatsOf(g, H), ab = t => t.team?.abbreviation, num = (st, k) => Number(st[k]);
    for (const [t, st] of [[A, sa], [H, sh]]) {
      const [m, att] = String(st['threePointFieldGoalsMade-threePointFieldGoalsAttempted'] || '').split('-').map(Number);
      if (att >= 15 && (m / att >= .5 || m / att <= .25)) {
        const positive = m / att >= .5;
        found.push({ who:'3p' + ab(t), teamId:t.team?.id, positive, score:2.5 + (positive ? m / att - .5 : .25 - m / att) * 10,
          text:`${ab(t)} is ${m} for ${att} from three.` });
      }
    }
    const tov = [num(sa, 'totalTurnovers') || num(sa, 'turnovers'), num(sh, 'totalTurnovers') || num(sh, 'turnovers')];
    if (tov.every(v => !isNaN(v)) && Math.abs(tov[0] - tov[1]) >= 6) {
      const [w, l, wv, lv] = tov[0] < tov[1] ? [A, H, tov[0], tov[1]] : [H, A, tov[1], tov[0]];
      found.push({ who:'to', teamId:w.team?.id, positive:true, score:2.5 + (lv - wv) / 4,
        text:`${ab(w)} is winning the turnover battle: ${lv} ${ab(l)} turnovers to ${wv}.` });
    }
    const reb = [num(sa, 'totalRebounds'), num(sh, 'totalRebounds')];
    if (reb.every(v => !isNaN(v)) && Math.abs(reb[0] - reb[1]) >= 10) {
      const [w, wv, lv] = reb[0] > reb[1] ? [A, reb[0], reb[1]] : [H, reb[1], reb[0]];
      found.push({ who:'reb', teamId:w.team?.id, positive:true, score:2 + (wv - lv) / 8, text:`${ab(w)} is dominating the glass, ${wv}–${lv} in rebounds.` });
    }
  }
  return insightsBox(g, found);
}

/* Baseball: home runs, hits, RBIs and a pitcher's strikeouts against the season; a long scoreless outing; a no-hit bid. */
const BASE_INS = [['batting', 'homeRuns', 'homeRuns', 'home run', 'home runs', 2], ['batting', 'hits', 'hits', 'hit', 'hits', 3], ['batting', 'RBIs', 'RBIs', 'RBI', 'RBIs', 4],
  ['pitching', 'strikeouts', 'strikeouts', 'strikeout', 'strikeouts', 8]];
function baseInsightRows(g){
  const rows = [];
  for (const t of g.s.boxscore?.players || []) for (const cat of t.statistics || []) {
    const keys = cat.keys || [];
    for (const a of cat.athletes || []) {
      if (!a.athlete?.id) continue;
      const val = k => { const i = keys.indexOf(k); return i < 0 ? 0 : parseFloat(String(a.stats?.[i] ?? '')) || 0; };
      for (const [type, box, log, one, many, min] of BASE_INS) {
        if (cat.type !== type || !val(box)) continue;
        rows.push({ id:String(a.athlete.id), name:a.athlete.displayName, team:t.team?.abbreviation, teamId:t.team?.id, type, box, log, one, many, min, value:val(box),
          ip:type === 'pitching' ? val('fullInnings.partInnings') : 0, er:type === 'pitching' ? val('earnedRuns') : 0, runs:type === 'pitching' ? val('runs') : 0, h:type === 'pitching' ? val('hits') : 0 });
      }
      // pitchers without a strikeout still count for scoreless outings and no-hit bids
      if (cat.type === 'pitching' && !val('strikeouts')) rows.push({ id:String(a.athlete.id), name:a.athlete.displayName,
        team:t.team?.abbreviation, teamId:t.team?.id, type:'pitching', box:'strikeouts', log:'strikeouts', one:'strikeout',
        many:'strikeouts', min:8, value:0, ip:val('fullInnings.partInnings'), er:val('earnedRuns'), runs:val('runs'), h:val('hits') });
    }
  }
  return rows;
}
function baseInsights(g){
  if (g.state === 'pre') return '';
  const found = [], logs = view.fbi?.logs || {}, live = g.state === 'in';
  for (const r of baseInsightRows(g)) {
    const subject = { who:r.id, teamId:r.teamId, positive:true };
    if (r.type === 'pitching') {
      if (r.ip >= 5 && r.h === 0) found.push({ ...subject, score:7, text:`${r.name} (${r.team}) ${live ? "hasn't allowed a hit" : 'allowed no hits'} through ${r.ip} innings.` });
      // no runs at all: unearned runs aren't scoreless
      else if (r.ip >= 7 && r.runs === 0) found.push({ ...subject, score:3.5, text:`${r.name} (${r.team}) has thrown ${r.ip} scoreless innings.` });
    }
    if (r.box === 'homeRuns' && r.value >= 2) {
      const multi = (logs[r.id] || []).filter(e => PX_N(e, 'homeRuns') >= 2).length;
      found.push({ ...subject, score:4 + r.value, text:`${r.name} (${r.team}) has ${r.value} home runs${logs[r.id] ? `, ${multi ? `his ${ordinal(multi + 1)} multi-homer game this season` : 'his first multi-homer game this season'}` : ''}.` });
      continue;
    }
    if (r.value) found.push(vsSeason(r, logs[r.id], r.log, r.one, r.many));
  }
  return insightsBox(g, found);
}

/* Soccer: ESPN has no player game logs for MLS or the NWSL, so team stats and the scoresheet: a brace or hat trick, possession,
   shots on target, a busy keeper. */
function soccerInsights(g){
  if (g.state === 'pre') return '';
  const found = [], [A, H] = orderedTeams(g);
  const goals = new Map();
  for (const p of g.s.plays || []) {
    if (!p.scoringPlay || /own goal/i.test(p.text || '')) continue;
    const name = ((p.text || '').match(/^Goal!.*?\.\s*([^(]+?)\s*\(/)?.[1] || (p.text || '').split(/[(]/)[0]).trim();
    if (!name) continue;
    const teamId = p.team?.id, who = `${teamId ?? ''}:${name}`;
    const scorer = goals.get(who) || { name, teamId, n:0 };
    scorer.n++;
    goals.set(who, scorer);
  }
  for (const [who, { name, teamId, n }] of goals) {
    if (n >= 2) found.push({ who, teamId, positive:true, score:n >= 3 ? 7 : 5,
      text:`${name} has ${n >= 3 ? `a hat trick (${n} goals)` : 'scored twice'}.` });
  }
  if (A && H) {
    const sa = teamStatsOf(g, A), sh = teamStatsOf(g, H), ab = t => t.team?.abbreviation, sc = t => Number(scoreOf(t.score ?? g.byId(t.team?.id)?.score)) || 0;
    const pos = [Number(sa.possessionPct), Number(sh.possessionPct)];
    if (pos.every(v => !isNaN(v))) {
      const [t, v] = pos[0] >= pos[1] ? [A, pos[0]] : [H, pos[1]];
      if (v >= 62) found.push({ who:'pos', teamId:t.team?.id, positive:true, score:2 + (v - 62) / 5, text:`${ab(t)} has ${Math.round(v)}% of the possession.` });
    }
    const on = [Number(sa.shotsOnTarget), Number(sh.shotsOnTarget)];
    if (on.every(v => !isNaN(v)) && Math.abs(on[0] - on[1]) >= 4) {
      const [w, l, wv, lv] = on[0] > on[1] ? [A, H, on[0], on[1]] : [H, A, on[1], on[0]];
      found.push({ who:'sot', teamId:w.team?.id, positive:true, score:2.5 + (wv - lv) / 4 + (sc(g.byId(w.team?.id)) <= sc(g.byId(l.team?.id)) ? .5 : 0), text:sc(g.byId(w.team?.id)) <= sc(g.byId(l.team?.id))
        ? `${ab(w)} leads ${wv}–${lv} in shots on target but isn't ahead.` : `${ab(w)} leads ${wv}–${lv} in shots on target.` });
    }
    for (const [t, st] of [[A, sa], [H, sh]]) {
      const sv = Number(st.saves);
      if (sv >= 6) found.push({ who:'sv' + ab(t), teamId:t.team?.id, positive:true, score:2 + (sv - 6) / 2, text:`${ab(t)}'s keeper has made ${sv} saves.` });
    }
  }
  return insightsBox(g, found, 'from the match stats');
}

async function fbLoadInsights(g){
  const game = view, x = game.fbi ||= { logs:{}, tried:new Set() };
  const want = insightPlayers(g).filter(id => !x.tried.has(id));
  if (!want.length) return;
  want.forEach(id => x.tried.add(id)); // reserve queued requests before any overlapping refresh
  await runPool(want, 4, async id => {
    try {
      x.logs[id] = await playerGameLog(g, id);
    } catch {
      x.tried.delete(id); // retry on the next refresh
    }
  });
  if (isCurrentGame(game)) renderGame();
}
function fbInsights(g){
  if (g.state === 'pre') return '';
  const found = fbRuns(g), logs = view.fbi?.logs || {};
  for (const r of fbInsightRows(g)) {
    const log = logs[r.id];
    if (!log?.length) continue;
    const [, key, one, many, kind, min] = FB_INS.find(x => x[0] === r.cat && x[1] === r.key);
    if (!(key in log[0].st)) continue; // this game log doesn't track the stat
    const subject = { who:r.id, teamId:r.teamId, positive:r.cat !== 'passing' || key !== 'interceptions' };
    const n = log.length, vals = log.map(e => Number(e.st[key]) || 0), prior = vals.reduce((a, b) => a + b, 0), best = Math.max(...vals);
    const unit = c => `${c} ${c === 1 ? one : many}`, games = `${n} game${n === 1 ? '' : 's'}`;
    if (kind === 'count') {
      if (r.value >= 2 && r.value >= prior / 2)
        found.push({ ...subject, score:r.value / ((prior + .5) / n), text:`${r.name} (${r.team}) has ${unit(r.value)} in this game, after ${prior ? prior : 'none'} in his previous ${games}.` });
      else if (r.value === 1 && prior === 0 && n >= 3)
        found.push({ ...subject, score:2.5, text:`${r.name} (${r.team}) has his first ${one} of the season, after none in his previous ${games}.` });
    } else if (r.value >= min) {
      const avg = prior / n;
      if (r.value > best && n >= 3) found.push({ ...subject, score:2 + r.value / Math.max(best, 1), text:`${r.name} (${r.team}) has ${unit(r.value)}, more than in any game this season (previous best: ${best}).` });
      else if (avg > 0 && r.value >= 1.7 * avg) found.push({ ...subject, score:r.value / avg, text:`${r.name} (${r.team}) has ${unit(r.value)}, well above his ${Math.round(avg)} per game.` });
    }
  }
  // Team: the turnover battle and third downs
  const [A, H] = orderedTeams(g), st = t => Object.fromEntries((t?.statistics || []).map(x => [x.name, x.displayValue]));
  if (A && H) {
    const sa = st(A), sh = st(H), ta = Number(sa.turnovers), th = Number(sh.turnovers), ab = t => t.team?.abbreviation;
    if (!isNaN(ta) && !isNaN(th) && Math.abs(ta - th) >= 2) {
      const [w, l, wv, lv] = ta < th ? [A, H, ta, th] : [H, A, th, ta];
      found.push({ who:'to', teamId:w.team?.id, positive:true, score:3 + (lv - wv), text:`${ab(w)} is winning the turnover battle: ${lv} ${ab(l)} turnovers to ${wv}.` });
    }
    for (const [t, s2] of [[A, sa], [H, sh]]) {
      const [c, a] = String(s2.thirdDownEff || '').split('-').map(Number);
      if (!(a >= 6)) continue;
      if (c / a <= .2) found.push({ who:'3d' + ab(t), teamId:t.team?.id, positive:false, score:3, text:`${ab(t)} is ${c} for ${a} on third down.` });
      else if (c / a >= .6) found.push({ who:'3d' + ab(t), teamId:t.team?.id, positive:true, score:3, text:`${ab(t)} is converting third downs: ${c} for ${a}.` });
    }
  }
  return insightsBox(g, found);
}
/* Football play tags: what the scoring play or turnover was, at a glance.
   "Touchdown · 49-yd pass", "FG · 51 yd", "Missed FG · 47 yd", "Interception at STAN 39 · 1-yd return", "Fumble · SMU recovers at SMU 8" */
// A field spot in ESPN play text: "STAN39", "STAN 39", "DET 30", "SMU05", "50" → "STAN 39"
const FB_SPOT = '(?:([A-Z]{2,5})\\s?(\\d{1,2})|(50))\\b';
const fbSpot = m => m ? (m[3] ? '50' : `${m[1]} ${Number(m[2])}`) : '';
const fbYd = n => `${n}-yd`;
// Return yards after a takeaway: "return 1 yard", "J.Lang to DET 45 for 15 yards", "for no gain", "End Of Play" (no return)
function fbReturnYds(after){
  if (/^\W*touchback/i.test(after)) return 'touchback';
  const m = after.match(/\breturn(?:ed)?\s+(?:for\s+)?(-?\d+)\s+yards?|\bfor\s+(-?\d+)\s+yards?/i);
  if (m) return Number(m[1] ?? m[2]);
  return /for no gain|\bEnd Of Play\b|^\W*$|^\s*\(/i.test(after) ? 0 : null;
}
const fbRetText = y => y == null ? '' : y === 'touchback' ? ' · touchback' : y > 0 ? ` · ${fbYd(y)} return` : y < 0 ? ` · ${fbYd(-y)} loss on return` : ' · no return';
function fbPlayLabel(g, p){
  const type = p.type?.text || '', text = fbCleanText(p.text).replace(/#\d+\s+/g, '');
  // On a scoring play, a "NO PLAY" after the TOUCHDOWN belongs to a re-run conversion try, not to the touchdown
  const ruled = p.scoringPlay ? text.split(/\bTOUCHDOWN\b/)[0] : text;
  if (/no play/i.test(type) || /\bNO PLAY\b/.test(ruled)) return '';
  if (/two-point|2pt|extra point|conversion|pat\b/i.test(type)) return ''; // a conversion try, not a score or takeaway of its own
  const yds = Number(p.statYardage) || 0, abbr = id => g.byId(id)?.team?.abbreviation || '';
  const kickYds = () => Number((text.match(/(\d+)[ -]yards?\s+field goal|field goal attempt from\s+(\d+)\s+yards?/i) || []).slice(1).find(Boolean)) || yds;
  let tag = '';
  // ESPN sometimes files a touchdown as a plain "Pass Reception" or "Rush" with only the play text saying so
  if (/touchdown/i.test(type) || (p.scoringPlay && /\bTOUCHDOWN\b/.test(text) && !/field goal|safety/i.test(type))) {
    const kind = /passing|pass reception|pass completion/i.test(type) ? 'pass' : /rushing|^rush$/i.test(type) ? 'run' : /interception/i.test(type) ? 'INT return'
      : /fumble/i.test(type) ? 'fumble return' : /punt/i.test(type) ? (/blocked/i.test(type) ? 'blocked punt return' : 'punt return')
      : /kickoff/i.test(type) ? 'kickoff return' : /field goal/i.test(type) ? 'blocked FG return' : '';
    const ret = /return/.test(kind) ? fbReturnYds(text.replace(/^.*?(?:intercepted|INTERCEPTED|RECOVERED|recovered|punts?|kicks?|blocked)\b/, '')) : null;
    const dist = typeof ret === 'number' ? ret : yds;
    tag = `Touchdown${kind ? ` · ${dist > 0 ? fbYd(dist) + ' ' : ''}${kind}` : ''}`;
  } else if (/field goal/i.test(type)) {
    tag = `${/blocked/i.test(type) ? 'Blocked FG' : /good/i.test(type) ? 'FG' : 'Missed FG'} · ${kickYds()} yd`;
  } else if (/safety/i.test(type)) {
    tag = 'Safety';
  } else if (/interception/i.test(type) || /\bintercepted by\b/i.test(text)) {
    const m = text.match(new RegExp(`intercepted by .*?\\bat (?:the )?${FB_SPOT}`, 'i'));
    tag = `Interception${m ? ' at ' + fbSpot(m) : ''}${m ? fbRetText(fbReturnYds(text.slice(m.index + m[0].length))) : ''}`;
  } else if (/fumble recovery/i.test(type)) {
    const m = text.match(new RegExp(`recovered by .*?\\bat (?:the )?${FB_SPOT}`, 'i')) || text.match(new RegExp(`\\brecovers at (?:the )?${FB_SPOT}`, 'i'));
    const who = abbr(p.end?.team?.id), own = /\(own\)/i.test(type), spot = fbSpot(m);
    tag = `Fumble${who ? ` · ${who} recovers` : own ? ' · recovered' : ' lost'}${spot ? ' at ' + spot : ''}${!own && m ? fbRetText(fbReturnYds(text.slice(m.index + m[0].length))) : ''}`;
  }
  return tag;
}
function fbPlayTag(g, p){
  const tag = fbPlayLabel(g, p);
  return tag ? `<span class="gstr fbtag">${esc(tag)}</span>` : '';
}
// The drive's result with its detail, from the last scoring play or takeaway: "Touchdown · 13-yd pass", "Missed FG · 47 yd"
function fbDriveResult(g, dr){
  const plays = dr.plays || [];
  for (let i = plays.length - 1; i >= 0; i--) {
    if (/\(own\)/i.test(plays[i].type?.text || '')) continue; // the offense kept the ball: not how the drive ended
    const tag = fbPlayLabel(g, plays[i]);
    if (tag) return tag;
  }
  const result = dr.displayResult || dr.result || '';
  if (/^punt$/i.test(result)) {
    // The punt's start is the line of scrimmage. The drive end also gives that spot when the play is missing it.
    const punt = [...plays].reverse().find(p => {
      const type = p.type?.text || '';
      return /\bpunt\b/i.test(type) && !/\bno play\b/i.test(`${type} ${p.text || ''}`);
    });
    const spot = punt?.start?.possessionText || punt?.start?.downDistanceText?.match(/\s+at\s+(.+)$/i)?.[1] || dr.end?.text;
    if (spot) return `Punt from ${spot}`;
  }
  // Turnover on downs: where the ball went over, and the down it failed on: "Downs at SMU 49 · 4th & 1"
  if (/downs/i.test(result) && dr.end?.text) {
    const last = [...plays].reverse().find(p => p.start?.downDistanceText && !/timeout|end of|penalty/i.test(p.type?.text || ''));
    const down = (last?.start.downDistanceText || '').replace(/\s+at\s+.*$/i, '');
    return `Downs at ${dr.end.text}${/^4th/i.test(down) ? ' · ' + down : ''}`;
  }
  return '';
}
const FB_SCORE_WORD = { touchdown:'Touchdown', 'field-goal':'Field goal', safety:'Safety' };
function nflField(g){
  // ESPN files a kickoff as its own one-play drive, so the latest drive is the latest one with a snap
  const isSnap = p => p.start?.yardsToEndzone != null && !/kickoff|timeout|end of|end period|extra point|two-point|coin toss/i.test(p.type?.text || '');
  const drives = fbDriveList(g), dr = [...drives].reverse().find(d => (d.plays || []).some(isSnap)) || drives[drives.length - 1];
  const plays = dr ? fbPlays(dr) : [];
  const allLast = drives.length ? fbPlays(drives[drives.length - 1]) : [], last = allLast[allLast.length - 1] || plays[plays.length - 1];
  const sit = view.sit || {};
  const awayAbbr = g.away?.team?.abbreviation, homeAbbr = g.home?.team?.abbreviation;
  // A score ends the latest drive: show it until the next drive starts
  const scorePlay = dr?.isScore ? [...plays].reverse().find(p => p.scoringPlay && FB_SCORE_WORD[p.scoringType?.name]) : null;
  const scoreTeam = scorePlay ? scorePlay.team.id : dr?.isScore ? String(dr.team?.id) : null;
  // Who has the ball now: ESPN's live situation, else the end of the latest play
  const possId = String(sit.possession || (scorePlay ? '' : last?.end?.team?.id || last?.possTeam || ''));
  const offense = possId ? g.byId(possId) : null;
  let now = null;
  const m = String(sit.possessionText || '').match(/^([A-Z&]+)\s+(\d+)$/);
  if (sit.possession && m) now = m[1] === awayAbbr ? Number(m[2]) : 100 - Number(m[2]);
  else if (sit.possession && sit.possessionText?.trim() === '50') now = 50;
  else if (sit.possession && sit.yardLine != null) now = fbAbs(g, sit.possession, sit.yardLine);
  else if (last?.end?.team?.id) now = fbAbs(g, last.end.team.id, last.end.yardsToEndzone);
  // ESPN can omit the live down and distance. A timeout's start describes the upcoming down;
  // a kickoff's end describes where the receiving team takes over.
  const recentDD = () => {
    for (const p of drives.slice(-2).flatMap(fbPlays).reverse()) {
      const timeoutDD = /timeout/i.test(p.type?.text || '') ? p.start?.downDistanceText : '';
      const dd = timeoutDD || p.end?.downDistanceText;
      if (dd) return dd;
    }
    return '';
  };
  const ddText = scorePlay ? '' : (sit.possession && sit.downDistanceText) || recentDD();
  const distance = sit.possession ? sit.distance : last?.end?.distance;
  // The drive: from where it started to the ball now (or the goal line, for a touchdown)
  const driveTeam = String(dr?.team?.id || '');
  // ESPN starts a drive where the kickoff was caught (the end zone, on a touchback), so use its first snap when it has one
  // Shown for the team with the ball (or the drive that just scored); a new possession has no drive until its first snap
  const snap = plays.find(p => p.possTeam === driveTeam && isSnap(p));
  const showDrive = !!snap && (scoreTeam ? true : possId === driveTeam);
  const start = showDrive ? fbAbs(g, driveTeam, snap.start.yardsToEndzone) : null;
  // A drive that scored ends at the goal line for its own touchdown; otherwise (a field goal, or a turnover the defense
  // returned for a score) at the spot of its last snap. ESPN's drive-level end yard line uses another coordinate system.
  const lastSnap = [...plays].reverse().find(p => p.possTeam === driveTeam && isSnap(p));
  const ownTd = scorePlay?.scoringType?.name === 'touchdown' && String(scoreTeam) === driveTeam;
  const end = !showDrive ? null : ownTd ? (driveTeam === String(g.away?.team?.id) ? 100 : 0)
    : scoreTeam ? fbAbs(g, driveTeam, lastSnap?.start?.yardsToEndzone) : now;
  const W = 120, U = 6, X = y => (10 + y) * U;
  let marks = '';
  if (start != null && end != null && driveTeam) {
    const c = fbColor(g, driveTeam), x1 = Math.min(X(start), X(end)), x2 = Math.max(X(start), X(end));
    marks += `<rect class="drive-band" x="${x1}" y="58" width="${Math.max(2, x2 - x1)}" height="44" rx="4" fill="${c}" opacity=".4"/>`; // a low band, so the ball and lines stand out
    marks += `<line x1="${X(start)}" x2="${X(start)}" y1="22" y2="138" stroke="#fff" stroke-width="2" stroke-dasharray="5 4" opacity=".85"/>`;
    marks += `<text x="${X(start)}" y="12" text-anchor="${start > 85 ? 'end' : start < 15 ? 'start' : 'middle'}" font-size="12" font-weight="700" fill="#fff">Drive start</text>`;
  }
  if (offense && now != null) {
    const dir = possId === String(g.away?.team?.id) ? 1 : -1;
    const fd = distance != null && /&/.test(ddText || '') ? Math.max(0, Math.min(100, now + dir * distance)) : null;
    if (fd != null) marks += `<line x1="${X(fd)}" x2="${X(fd)}" y1="0" y2="160" stroke="#f5d90a" stroke-width="3"/>`;
    marks += `<line x1="${X(now)}" x2="${X(now)}" y1="0" y2="160" stroke="#3b82f6" stroke-width="3"/>`;
    marks += `<g transform="translate(${X(now)},80)"><ellipse rx="13" ry="8" fill="#8b4513" stroke="#fff" stroke-width="2"/><path d="M${dir*19},0 l${-dir*7},-6 v12z" fill="#fff"/></g>`;
  }
  let lines = '';
  for (let y = 0; y <= 100; y += 5) lines += `<line x1="${X(y)}" x2="${X(y)}" y1="0" y2="160" stroke="var(--field-line)" stroke-width="${y % 10 === 0 ? 1.5 : .7}"/>`;
  let labels = '';
  for (let y = 10; y < 100; y += 10) labels += `<text x="${X(y)}" y="155" text-anchor="middle" font-size="12" fill="rgba(255,255,255,.75)" font-weight="700">${y <= 50 ? y : 100 - y}</text>`;
  const ez = (x0, abbr, c, rot) => `<rect x="${x0}" y="0" width="${10*U}" height="160" fill="${c}" opacity=".9"/><text x="${x0 + 5*U}" y="80" transform="rotate(${rot} ${x0 + 5*U} 80)" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-weight="800" font-size="16">${esc(abbr)}</text>`;
  // Header: a score (with the play that did it), or the team with the ball (its logo) and the down, distance and spot
  const driveLine = d => d?.description ? `<div class="fbsub">Drive: ${esc(d.description)}</div>` : '';
  const starsLine = d => { const st = fbDriveStars(d); return st.length ? `<div class="fbsub fbstars">${st.map(esc).join(' · ')}</div>` : ''; };
  let head;
  if (scoreTeam) {
    const c = g.byId(scoreTeam), mine = isMine(g.league, scoreTeam);
    const word = FB_SCORE_WORD[scorePlay?.scoringType?.name] || dr.displayResult || 'Score';
    head = `<div class="fbscore${mine ? ' mine' : ''}" style="--tc:${fbColor(g, scoreTeam)}">${mine ? '<span class="goal-light" aria-hidden="true"></span>' : ''}${img(logoOf(c?.team), 'logo', c?.team?.abbreviation)}
      <div><div class="fbword">${esc(word)}${mine ? '!' : ''}</div>${scorePlay?.text ? `<div class="fbsub">${esc(fbScoreText(scorePlay.text))}</div>` : ''}</div></div>`;
  } else if (offense) {
    const spot = ddText || (sit.possessionText ? `Ball at ${sit.possessionText}` : `${offense.team?.abbreviation || ''} ball`);
    const thisDrive = dr && possId === driveTeam ? dr : null;
    head = `<div class="fbposs">${img(logoOf(offense.team), 'logo', offense.team?.abbreviation)}<div><div class="fbword">${esc(spot)}</div>${driveLine(thisDrive)}${starsLine(thisDrive)}</div></div>`;
  } else head = `<div class="fbposs"><div><div class="fbword">${esc(dr?.displayResult ? `After the ${dr.displayResult.toLowerCase()}` : 'Between plays')}</div></div></div>`;
  const lp = sit.lastPlay?.text || last?.text || '';
  return `<div class="box">${head}
    <div class="small" style="margin:8px 0">Timeouts: ${esc(awayAbbr)} ${esc(sit.awayTimeouts ?? '–')} · ${esc(homeAbbr)} ${esc(sit.homeTimeouts ?? '–')}</div>
    <svg viewBox="0 0 ${W*U} 160" width="100%" style="display:block;border-radius:8px;background:var(--field)" role="img" aria-label="${esc(offense ? `${offense.team?.abbreviation} ball${sit.possessionText ? ' at ' + sit.possessionText : ''}` : 'Field')}">
      ${ez(0, awayAbbr, g.ac, -90)}${ez(110*U, homeAbbr, g.hc, 90)}${lines}${labels}${marks}</svg>
    <div class="legend">${start != null ? '<span><i style="background:#fff;outline:1px dashed var(--muted)"></i>Drive start</span>' : ''}${offense ? '<span><i style="background:#3b82f6"></i>Line of scrimmage</span><span><i style="background:#f5d90a"></i>First down</span>' : ''}</div>
    ${lp ? `<div class="lastplay" style="margin-top:12px"><span class="lbl">Last play</span>${esc(lp)}</div>` : ''}</div>`;
}

/* MLB diamond + strike zone */
function mlbDiamond(g){
  const plays = g.s.plays || [];
  const sit = view.sit || {};
  const pitches = plays.filter(p => p.summaryType === 'P');
  const lastPitch = pitches[pitches.length - 1];
  const abId = sit.lastPlay?.atBatId || lastPitch?.atBatId;
  const abPitches = pitches.filter(p => p.atBatId === abId);
  const balls = sit.balls ?? lastPitch?.resultCount?.balls ?? 0;
  const strikes = sit.strikes ?? lastPitch?.resultCount?.strikes ?? 0;
  const outs = sit.outs ?? plays[plays.length - 1]?.outs ?? 0;
  const on = [sit.onFirst, sit.onSecond, sit.onThird].map(Boolean);
  const startAB = [...plays].reverse().find(p => p.type?.type === 'start-batterpitcher');
  const batter = sit.batter?.athlete?.displayName, pitcher = sit.pitcher?.athlete?.displayName;
  const matchup = batter && pitcher ? `${batter} vs. ${pitcher}` : (startAB?.text || '');
  const dots = (n, max) => `<span class="dots">${Array.from({ length:max }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`;
  const base = (x, y, lit) => `<rect x="${x-13}" y="${y-13}" width="26" height="26" transform="rotate(45 ${x} ${y})" fill="${lit ? 'var(--accent)' : 'none'}" stroke="var(--muted)" stroke-width="2"/>`;
  const diamond = `<svg viewBox="0 0 140 120" width="140" height="120" role="img" aria-label="Runners on base">
    ${base(70, 22, on[1])}${base(112, 64, on[0])}${base(28, 64, on[2])}<path d="M62 98h16v8l-8 8-8-8z" fill="var(--muted)"/></svg>`;
  // Strike zone: ESPN pitch coordinates, zone approx x 85–145, y 145–200
  const zx = x => (x - 20) * 1.1, zy = y => (y - 80) * 1.1;
  const color = t => /ball/.test(t) ? '#3b82f6' : /strike|foul/.test(t) ? '#e11d48' : '#16a34a';
  const pts = abPitches.filter(p => p.pitchCoordinate).map((p, i) =>
    `<g><circle cx="${zx(p.pitchCoordinate.x).toFixed(1)}" cy="${zy(p.pitchCoordinate.y).toFixed(1)}" r="9" fill="${color(p.type?.type || '')}" opacity=".9"/><text x="${zx(p.pitchCoordinate.x).toFixed(1)}" y="${zy(p.pitchCoordinate.y).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="10" fill="#fff" font-weight="700">${i+1}</text></g>`).join('');
  const zone = `<svg viewBox="0 0 190 200" width="190" height="200" role="img" aria-label="Pitch locations for the current at-bat">
    <rect x="${zx(85)}" y="${zy(145)}" width="${66}" height="${60.5}" fill="none" stroke="var(--zone)" stroke-width="2"/>${pts}</svg>`;
  const list = abPitches.map((p, i) => `<li>${i+1}. ${esc(p.type?.text)}${p.pitchType?.text ? ` · ${esc(p.pitchType.text)}` : ''}${p.pitchVelocity ? ` ${esc(p.pitchVelocity)} mph` : ''}</li>`).join('');
  const lp = [...plays].reverse().find(p => p.type?.type === 'play-result');
  return `<div class="box"><h3>${esc(g.st?.detail || g.comp.status?.type?.detail || '')}</h3>
    <div class="situ">${diamond}
      <div><div class="count"><span>B ${dots(balls, 4)}</span><span>S ${dots(strikes, 3)}</span><span>O ${dots(outs, 3)}</span></div>
      <div style="margin-top:8px;font-weight:600">${esc(matchup)}</div>
      ${lp ? `<div class="lastplay" style="margin-top:8px"><span class="lbl">Last play</span>${esc(lp.text)}</div>` : ''}</div>
      ${abPitches.length ? `<div style="display:flex;gap:12px;align-items:flex-start">${zone}<ol class="pitchlist" style="list-style:none;padding:0">${list}</ol></div>` : ''}
    </div>
    <div class="legend"><span><i style="background:#3b82f6"></i>Ball</span><span><i style="background:#e11d48"></i>Strike / foul</span><span><i style="background:#16a34a"></i>In play</span></div></div>`;
}

/* NBA live + shot chart */
function nbaLive(g){
  const plays = g.s.plays || [];
  const last = plays[plays.length - 1];
  if (!last) return '';
  // Current run: consecutive points by one team
  let run = { team:null, pts:0, opp:0 };
  for (let i = plays.length - 1; i >= 0; i--) {
    const p = plays[i];
    if (!p.scoringPlay) continue;
    if (!run.team) run.team = p.team?.id;
    if (p.team?.id === run.team) run.pts += p.scoreValue || 0; else break;
  }
  const runTeam = g.byId(run.team);
  const lpLogo = isNeutralPlay(last) ? '' : teamLogoById(g, last.team?.id);
  return `<div class="box"><div class="lastplay"><span class="lbl">Last play · ${esc(nbaPer(last.period?.number))} ${esc(last.clock?.displayValue || '')}</span>${lpLogo ? `<div class="lpline">${img(lpLogo, 'logo', '')}<div>${esc(last.text)}</div></div>` : esc(last.text)}</div>
    ${run.pts >= 6 ? `<div class="small" style="margin-top:8px"><b>${esc(runTeam?.team?.abbreviation)}</b> on a ${run.pts}–0 run</div>` : ''}</div>`;
}
function nbaShots(g){
  const all = (g.s.plays || []).filter(p => p.shootingPlay && p.coordinate && Math.abs(p.coordinate.x) < 100 && Math.abs(p.coordinate.y) < 100 && !/free throw/i.test(p.type?.text || ''));
  if (!all.length) return '';
  const periods = all.map(p => p.period?.number);
  const inPeriod = all.filter(p => view.period === 'all' || periodNumber(p.period?.number) === Number(view.period));
  const shots = inPeriod.filter(p => view.shotTeam === 'all' || String(p.team?.id) === view.shotTeam);
  const by = [g.away, g.home].map(c => ({ id:String(c?.team?.id), abbr:c?.team?.abbreviation, col:c === g.home ? g.hc : g.ac }));
  const colOf = id => by.find(b => b.id === String(id))?.col || 'var(--muted)';
  // Court: basket ≈ (25, 2), baseline ≈ y -3.25. Show only as deep as the shots go (at least past the arc).
  const S = 10, deep = Math.min(44, Math.max(29, ...shots.map(p => p.coordinate.y + 3)));
  const X = x => x * S, Y = y => (y + 3.25) * S, H = Y(deep);
  const line = 'stroke="var(--court-line)" stroke-width="2" fill="none"';
  const court = `<rect x="0" y="0" width="${50*S}" height="${H}" fill="var(--court)"/>
    <rect x="${X(17)}" y="0" width="${16*S}" height="${Y(15.75)}" fill="var(--court-paint)"/>
    <rect x="${X(17)}" y="0" width="${16*S}" height="${Y(15.75)}" ${line}/>
    <path d="M${X(19)},${Y(15.75)} A${6*S},${6*S} 0 0 0 ${X(31)},${Y(15.75)}" ${line}/>
    <path d="M${X(3)},0 V${Y(10.5)} A${23.75*S},${23.75*S} 0 0 0 ${X(47)},${Y(10.5)} V0" ${line}/>
    <line x1="${X(22)}" x2="${X(28)}" y1="${Y(-.25)}" y2="${Y(-.25)}" stroke="var(--court-line)" stroke-width="3"/>
    <circle cx="${X(25)}" cy="${Y(2)}" r="${0.75*S}" fill="none" stroke="#f08a24" stroke-width="2.5"/>
    <rect x="0" y="0" width="${50*S}" height="${H}" ${line}/>`;
  const marks = shots.map(p => {
    const c = colOf(p.team?.id), x = X(p.coordinate.x), y = Y(p.coordinate.y);
    const tip = `<title>${esc(p.text)}</title>`;
    return p.scoringPlay
      ? `<circle cx="${x}" cy="${y}" r="8" fill="${c}" stroke="var(--surface)" stroke-width="2">${tip}</circle>`
      : `<g stroke="${c}" stroke-width="3" stroke-linecap="round">${tip}<line x1="${x-6}" y1="${y-6}" x2="${x+6}" y2="${y+6}"/><line x1="${x-6}" y1="${y+6}" x2="${x+6}" y2="${y-6}"/></g>`;
  }).join('');
  // per-team tally for the selected period: field goals and threes
  const tally = by.map(b => {
    const t = inPeriod.filter(p => String(p.team?.id) === b.id), threes = t.filter(p => p.pointsAttempted === 3 || /three point/i.test(p.text || ''));
    return `<span class="stally"><i style="background:${b.col}"></i><b>${esc(b.abbr)}</b> ${t.filter(p => p.scoringPlay).length}/${t.length} FG · ${threes.filter(p => p.scoringPlay).length}/${threes.length} 3PT</span>`;
  }).join('');
  return `<div class="box"><h3>Shot chart</h3>
    <div class="stallies">${tally}</div>
    <div class="pchips"><button class="chip" data-shot="all" aria-pressed="${view.shotTeam==='all'}">Both</button>${by.map(b => `<button class="chip" data-shot="${esc(b.id)}" aria-pressed="${view.shotTeam===b.id}"><span class="sw" style="background:${b.col}"></span>${esc(b.abbr)}</button>`).join('')}</div>
    ${periodChips(periods, nbaPer)}
    <svg viewBox="-4 -4 ${50*S + 8} ${H + 8}" width="100%" style="max-width:520px;display:block;margin:4px auto 0" role="img" aria-label="Shot chart: ${shots.filter(p => p.scoringPlay).length} of ${shots.length} shots made">${court}${marks}</svg>
    <div class="legend"><span><svg width="12" height="12" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="var(--muted)"/></svg>Make</span><span><svg width="12" height="12" viewBox="0 0 12 12"><path d="M2 2L10 10M2 10L10 2" stroke="var(--muted)" stroke-width="2.2" stroke-linecap="round"/></svg>Miss</span></div></div>`;
}

/* NHL live + shot chart */
// The team stat each kind of play adds to, for the line under the last play
const NHL_PLAY_STAT = { shot:['shotsTotal', 'SOG'], goal:['shotsTotal', 'SOG'], faceoff:['faceoffsWon', 'FO won'], hit:['hits', 'Hits'],
  block:['blockedShots', 'Blocks'], giveaway:['giveaways', 'Giveaways'], takeaway:['takeaways', 'Takeaways'] };
function nhlPenaltyTeams(plays, index){
  const { clock, period } = plays[index];
  const teams = new Set();
  // ESPN records separate penalties at the same stoppage. A faceoff can share the clock but starts a new play.
  for (let i = index; i >= 0; i--) {
    const p = plays[i];
    if (i !== index && (!clock || period == null || p.clock !== clock || p.period !== period)) break;
    if (!p.penalty && !/^(Stoppage|(?:.+ )?Time[ -]?out)$/i.test(p.label)) break;
    if (p.penalty?.min > 0 && p.team) teams.add(p.team);
  }
  return teams;
}
function nhlLive(g){
  const m = hockeyGame(g), plays = m?.plays || [];
  const index = plays.findLastIndex(p => !NHL_SKIP.test(p.label) && p.text), last = plays[index];
  if (!last) return '';
  const statOf = (c, k) => hockeyTeam(m, c?.team?.id)?.stats[k];
  const logo = hockeyNeutral(last) ? '' : teamLogoById(g, hockeyStatTeam(last) || undefined);
  const gk = hockeyGoalKind(g, last);
  // The header keeps the running SOG count. Here, underline the teams whose last-play stat changed.
  const penalty = !!last.penalty;
  const hit = penalty ? ['penaltyMinutes', 'PIM'] : NHL_PLAY_STAT[last.kind];
  const teams = penalty ? nhlPenaltyTeams(plays, index) : new Set([hockeyStatTeam(last)]);
  const line = ([k, label]) => {
    const vals = [g.away, g.home].map(c => [c, statOf(c, k)]);
    if (vals.some(([, v]) => v == null)) return '';
    return `${esc(label)} ${vals.map(([c, v]) => `<b>${esc(c?.team?.abbreviation)} ${teams.has(String(c?.team?.id))
      ? `<span class="stathit">${esc(v)}</span>` : esc(v)}</b>`).join(' · ')}`;
  };
  const stats = hit ? line(hit) : '';
  const clock = hockeyClk(m, last);
  return `<div class="box"><div class="lastplay"><span class="lbl">Last play${clock ? ' · ' + esc(clock) : ''}</span>${logo ? `<div class="lpline"${gk === 'opp' ? ' style="opacity:.6"' : ''}>${img(logo, 'logo', '')}<div>${gk === 'mine' ? goalBanner(g, { team:{ id:last.team } }) : ''}${hockeyGoalTag(last)}${esc(last.text)}</div></div>` : esc(last.text)}</div>
    ${stats ? `<div class="small" style="margin-top:8px">${stats}</div>` : ''}</div>`;
}
// ESPN rink coordinates are feet from center ice (x −100…100, goal lines at ±89; y −42.5…42.5).
// Every attempt is flipped onto one half so both teams shoot at the same net.
function nhlShots(g){
  const all = nhlRegPlays(g).filter(p => (p.kind === 'goal' || p.kind === 'shot' || p.kind === 'miss') && p.located);
  if (!all.length) return '';
  const periods = all.map(p => p.period);
  const shots = all.filter(p => (view.period === 'all' || p.period === Number(view.period)) && (view.shotTeam === 'all' || p.team === view.shotTeam));
  const S = 6, X = x => (x - 25) * S, Y = y => (42.5 - y) * S; // shows x 25…100 (blue line to end boards)
  const by = [g.away, g.home].map(c => ({ id:String(c?.team?.id), abbr:c?.team?.abbreviation, col:c === g.home ? g.hc : g.ac }));
  const colOf = id => by.find(b => b.id === String(id))?.col || 'var(--muted)';
  const goals = shots.filter(p => p.kind === 'goal').length, onNet = shots.filter(p => p.kind !== 'miss').length;
  const chances = nhlChances(g), shownXg = shots.reduce((t, p) => t + (chances.shot.get(p.id)?.xg || 0), 0);
  const dots = shots.map(p => {
    const flip = p.x < 0 ? -1 : 1, x = p.x * flip, y = p.y * flip;
    const c = colOf(p.team), kind = p.kind;
    const mark = kind === 'goal' ? `<circle cx="${X(x)}" cy="${Y(y)}" r="7" fill="${c}" stroke="var(--text)" stroke-width="1.5"/>`
      : kind === 'miss' ? `<path d="M${X(x)-4},${Y(y)-4}l8,8m0,-8l-8,8" stroke="${c}" stroke-width="2" fill="none"/>`
      : `<circle cx="${X(x)}" cy="${Y(y)}" r="5" fill="none" stroke="${c}" stroke-width="2"/>`;
    const q = chances.shot.get(p.id);
    return `<g><title>${esc(p.text)}${q ? ` · ${q.xg.toFixed(2)} xG${q.hd ? ' · high danger' : ''}` : ''}</title>${mark}</g>`;
  }).join('');
  const rink = `<path d="M0,0 H${X(72)} A${28*S},${28*S} 0 0 1 ${X(100)},${Y(14.5)} V${Y(-14.5)} A${28*S},${28*S} 0 0 1 ${X(72)},${Y(-42.5)} H0" fill="none" stroke="var(--border)" stroke-width="2"/>
    <line x1="${X(25)}" x2="${X(25)}" y1="0" y2="${Y(-42.5)}" stroke="#3b82f6" stroke-width="4" opacity=".6"/>
    <line x1="${X(89)}" x2="${X(89)}" y1="${Y(38)}" y2="${Y(-38)}" stroke="#e11d48" stroke-width="2" opacity=".6"/>
    <path d="M${X(89)},${Y(4)} a${6*S},${4*S} 0 0 0 0,${8*S}" fill="#3b82f6" opacity=".15" stroke="#e11d48" stroke-width="1.5"/>
    <rect x="${X(89)}" y="${Y(3)}" width="${3.3*S}" height="${6*S}" fill="none" stroke="var(--text)" stroke-width="2"/>
    ${[22, -22].map(y => `<circle cx="${X(69)}" cy="${Y(y)}" r="${15*S}" fill="none" stroke="#e11d48" stroke-width="1.5" opacity=".45"/><circle cx="${X(69)}" cy="${Y(y)}" r="4" fill="#e11d48" opacity=".6"/>`).join('')}`;
  return `<div class="box"><h3>Shot chart <span class="sub">${goals} goal${goals === 1 ? '' : 's'} · ${shownXg.toFixed(1)} xG · ${onNet} on net · ${shots.length} attempts</span></h3>
    <div class="pchips"><button class="chip" data-shot="all" aria-pressed="${view.shotTeam==='all'}">Both</button>${by.map(b => `<button class="chip" data-shot="${esc(b.id)}" aria-pressed="${view.shotTeam===b.id}"><span class="sw" style="background:${b.col}"></span>${esc(b.abbr)}</button>`).join('')}</div>
    ${periodChips(periods, n => hockeyPerName(hockeyGame(g), n))}
    <svg viewBox="0 0 ${75*S} ${85*S}" width="100%" style="max-width:420px;display:block;margin:0 auto" role="img" aria-label="Shot chart">${rink}${dots}</svg>
    <div class="legend"><span>● filled: goal</span><span>○ saved</span><span>× missed the net</span><span>Blocked shots aren't shown</span></div></div>`;
}
