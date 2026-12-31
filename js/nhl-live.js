/* ---------- NHL in-game ---------- */
async function runPool(items, n, fn){
  const q = [...items];
  await Promise.all(Array.from({ length:Math.min(n, q.length) }, async () => { while (q.length) { const it = q.shift(); try { await fn(it); } catch {} } }));
}
// The game's plays from the hockey model (js/hockey.js), shootout left out
const nhlRegPlays = g => (hockeyGame(g)?.plays || []).filter(p => !p.shootout);
// Work worth keeping between redraws, per model (a refresh brings a new summary, so a new model)
const nhlMemos = new WeakMap();
function nhlMemo(g, key, fresh, fn){
  const m = hockeyGame(g);
  if (!m) return fn();
  const memos = nhlMemos.get(m) || (nhlMemos.set(m, {}), nhlMemos.get(m));
  const hit = memos[key];
  if (hit && hit.fresh === fresh) return hit.value;
  const value = fn();
  memos[key] = { fresh, value };
  return value;
}
/* ---------- Expected goals and high-danger chances ----------
   Each unblocked attempt (shot on goal, goal or miss) gets the chance it goes in, from ESPN's shot coordinates (feet
   from center ice; goal lines at x = ±89) and the shot type in the play text. A logistic model fitted on 12,504
   unblocked attempts (869 goals) from ESPN's NHL play-by-play, Nov 8–28, 2026; on held-out shots it predicted 215 goals
   for 217 actual (AUC 0.75, about what public models get). In ESPN's data a quick follow-up shot doesn't score more often
   than a fresh one from the same spot, so there's no rebound bonus. Blocked shots (ESPN places them where they were
   blocked), empty-net attempts and the shootout are left out.
   High-danger chances: unblocked attempts from the inner slot, within 25 feet and 45° of the net (13% of them scored in
   that sample, against 5% from everywhere else; about 11 a team per game). */
const NHL_XG = { base:-0.326, perFoot:-0.056, perDegree:-0.018, tip:-1.208, wrap:-0.947, backhand:-0.807, slap:0.455 };
function nhlXgOf(dist, angle, kind = {}){
  const z = NHL_XG.base + NHL_XG.perFoot * dist + NHL_XG.perDegree * angle + (kind.tip ? NHL_XG.tip : 0)
    + (kind.wrap ? NHL_XG.wrap : 0) + (kind.backhand ? NHL_XG.backhand : 0) + (kind.slap ? NHL_XG.slap : 0);
  return 1 / (1 + Math.exp(-z));
}
const XG_OF = { nhl:nhlXgOf, pwhl:pwhlXgOf }; // each league's own fit
/* Score effects: a trailing team takes more of the shot attempts, a leading one fewer. Weighting each attempt so every
   score state averages out (leaders take about 46% of attempts up one, 43% up two, 41% up three or more) gives a fairer
   read on who's carrying play. Approximate league-wide shares, the usual public method. */
const NHL_SCORE_SHARE = { 1:.46, 2:.43, 3:.41 };
function NHL_SCORE_WEIGHT(diff){
  if (!diff) return 1;
  const share = NHL_SCORE_SHARE[Math.min(Math.abs(diff), 3)];
  return diff > 0 ? .5 / share : .5 / (1 - share);
}
const nhlShotKind = type => ({ tip:type === 'tip' || type === 'deflection', wrap:type === 'wrap', backhand:type === 'backhand', slap:type === 'slap' });
// Expected goals, high-danger chances, shot attempts and goaltending, from the model's plays. shot: each unblocked
// attempt's numbers by play id.
function nhlChances(g){
  const goalsKnown = Object.keys(g.nx?.lines?.goals || {}).length; // goal personnel can arrive later
  return nhlMemo(g, 'chances', goalsKnown, () => nhlChancesFrom(g));
}
function nhlChancesFrom(g){
  const m = hockeyGame(g), plays = nhlRegPlays(g), sides = nhlSides(g);
  const other = tid => sides.find(t => t.id !== tid)?.id;
  const unblocked = p => p.kind === 'goal' || p.kind === 'shot' || p.kind === 'miss';
  // every attempt is the shooter's team's, a blocked shot too (the model credits it so, a teammate's block included)
  const shooter = p => unblocked(p) || p.kind === 'block' ? p.team : null;
  // which net each team attacked in each period: the side most of its attempts came from
  const side = {};
  for (const p of plays) if (unblocked(p) && p.located) { const k = `${p.team}|${p.period}`; side[k] = (side[k] || 0) + p.x; }
  const by = Object.fromEntries(sides.map(t => [t.id, { xg:0, hd:0, att:0, shots:0, goals:0, evAtt:0, evAdj:0 }])); // goals: those the xG counts (no empty-net goals)
  const shot = new Map();
  // Goalies: the one in net is named on saves (the "saver") and misses; a goal goes to whoever was last in net
  const goalies = {}, inNet = {};
  const boxGoalie = tid => { const a = m?.goalies[tid]?.[0]; return a ? { id:a.id, name:a.name } : null; };
  const score = Object.fromEntries(sides.map(t => [t.id, 0]));
  for (const p of plays) {
    const tid = shooter(p);
    if (!tid || !by[tid]) continue;
    const def = other(tid);
    const gp = p.players.find(x => x.role === 'goalie');
    if (gp?.id || gp?.name) inNet[def] = { id:gp.id || gp.name, name:gp.name }; // the PWHL's feed names him without an ESPN id
    by[tid].att++;
    // even strength, adjusted for score: a leading team's attempts count a little more, a trailing team's a little less
    if (p.strength === 'ev') { by[tid].evAtt++; by[tid].evAdj += NHL_SCORE_WEIGHT(score[tid] - score[def]); }
    if (p.kind === 'goal') score[tid]++;
    if (!unblocked(p) || !p.located || p.emptyNet) continue;
    const dir = (side[`${tid}|${p.period}`] ?? p.x) < 0 ? -1 : 1;
    const x = p.x * dir, y = p.y * dir;
    const dist = Math.hypot(89 - x, y), angle = Math.atan2(Math.abs(y), Math.max(89 - x, 0.1)) * 180 / Math.PI;
    const xg = (XG_OF[g.league] || nhlXgOf)(dist, angle, nhlShotKind(p.shotType));
    const hd = dist <= 25 && angle <= 45;
    by[tid].xg += xg; by[tid].shots++;
    if (p.kind === 'goal') by[tid].goals++;
    if (hd) by[tid].hd++;
    shot.set(p.id, { xg, hd, dist, angle });
    // a goal: the goalie on the ice for it (from the goal's personnel, loaded for Lines tonight) if we have it, so a
    // relief goalie who concedes before making a save isn't missed; otherwise whoever was last in net
    const onIce = p.kind === 'goal' ? nhlGoalieOnIce(g, p.id, def) : null;
    if (onIce) inNet[def] = onIce;
    const gk = inNet[def] || boxGoalie(def);
    if (gk) { const r = goalies[gk.id] ||= { ...gk, team:def, xga:0, ga:0, faced:0 }; r.xga += xg; r.faced++; if (p.kind === 'goal') r.ga++; }
  }
  // attack direction by team and period (+1: toward x = +89), for faceoff zones; teams switch ends together, so one
  // team's direction gives the other's
  const dir = Object.fromEntries(Object.entries(side).map(([k, v]) => [k, v < 0 ? -1 : 1]));
  for (const k of Object.keys(dir)) { const [tid, per] = k.split('|'), o = other(tid); if (o && dir[`${o}|${per}`] == null) dir[`${o}|${per}`] = -dir[k]; }
  return { by, shot, goalies:Object.values(goalies), dir };
}
// The goalie on the ice for a goal, from its personnel (Lines tonight loads every goal's), or null
function nhlGoalieOnIce(g, playId, tid){
  const on = g.nx?.lines?.goals?.[playId]?.on?.[tid] || [];
  const id = on.find(i => nhlLinePos(g, tid, i) === 'G');
  if (!id) return null;
  return { id:String(id), name:nhlName(g, tid, id, (g.nx?.roster?.[tid] || []).find(e => String(e.playerId) === String(id))?.displayName || 'Goalie') };
}
const fmtGsax = v => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;
function nhlGsaxLine(g, ch){
  const list = ch.goalies.filter(r => r.faced >= 3);
  if (!list.length) return '';
  const order = [String(g.away?.team?.id), String(g.home?.team?.id)];
  list.sort((a, b) => order.indexOf(a.team) - order.indexOf(b.team));
  return `<div class="small gsax">Goaltending: ${list.map(r => { const v = r.xga - r.ga;
    return `<b>${esc(r.name)}</b> <span class="${v >= 0.5 ? 'lgf' : v <= -0.5 ? 'lga' : ''}">${fmtGsax(v)} GSAx</span> (${r.ga} GA on ${r.xga.toFixed(1)} xG)`; }).join(' · ')}</div>`;
}
const hockeyHasMisses = g => !g.hockeyPlays; // the PWHL's Game Center lists no shots that missed the net
// Gamecast and summary: expected goals, high-danger chances and shot attempts, side by side with goals
function nhlChancesBox(g){
  if (g.state === 'pre') return '';
  const ch = nhlChances(g), [A, H] = [g.away, g.home].map(c => ({ id:String(c?.team?.id), abbr:c?.team?.abbreviation, col:c === g.home ? g.hc : g.ac, goals:Number(scoreOf(c?.score)) || 0 }));
  const a = ch.by[A.id], h = ch.by[H.id];
  if (!a || !h || a.shots + h.shots < 4) return '';
  const share = a.xg + h.xg ? a.xg / (a.xg + h.xg) : .5;
  const misses = hockeyHasMisses(g);
  const row = (t, v) => `<tr><td><b>${esc(t.abbr)}</b></td><td class="num">${t.goals}</td><td class="num"><b>${v.xg.toFixed(1)}</b></td><td class="num">${v.hd}</td><td class="num">${v.att}</td></tr>`;
  return `<div class="box"><h3>Chances <span class="sub">expected goals (xG) from shot location and type</span></h3>
    <div class="xgbar" role="img" aria-label="${esc(A.abbr)} ${Math.round(share * 100)}% of expected goals"><span style="width:${(share * 100).toFixed(1)}%;background:${A.col}"></span><span style="background:${H.col}"></span></div>
    <div class="tablewrap"><table class="stand xgt"><thead><tr><th></th><th class="num">G</th><th class="num">xG</th><th class="num" title="High-danger chances">HD</th><th class="num" title="${misses ? 'Shot attempts, blocked included' : 'Shots on goal and blocked shots'}">Att</th></tr></thead>
    <tbody>${row(A, a)}${row(H, h)}</tbody></table></div>
    ${nhlGsaxLine(g, ch)}
    <div class="note">xG adds up each ${misses ? 'unblocked shot' : 'shot on goal'}'s chance of scoring, from its distance, angle and type.${misses ? '' : ' The PWHL doesn’t list shots that miss the net.'} HD: high-danger chances, from the inner slot. GSAx: goals saved above expected, the xG a goalie faced minus the goals allowed. Empty-net shots aren't counted.</div></div>`;
}
// Shots on goal by period, counted from the play-by-play (saved shots plus goals): every regulation period (blank until
// played, like the line score), then overtime only if it happened
function nhlShotsByPeriod(g){
  if (g.state === 'pre') return null;
  const plays = nhlRegPlays(g).filter(hockeyOnGoal);
  if (!plays.length) return null;
  const played = Math.max(g.away?.linescores?.length || 0, g.home?.linescores?.length || 0, ...plays.map(p => p.period));
  const periods = Array.from({ length:Math.max(3, played) }, (_, i) => i + 1);
  const side = c => {
    const mine = plays.filter(p => p.team === String(c?.team?.id));
    return { by:periods.map(n => n <= played ? mine.filter(p => p.period === n).length : null), total:mine.length };
  };
  return { periods, away:side(g.away), home:side(g.home) };
}
// Team Stats rows: shots on goal in each period played, under the game total
function nhlShotPeriodRows(g, a, h){
  const sp = nhlShotsByPeriod(g);
  if (!sp) return '';
  const [A, H] = String(a?.team?.id) === String(g.away?.team?.id) ? [sp.away, sp.home] : [sp.home, sp.away];
  return sp.periods.map((n, i) => A.by[i] == null ? '' : cmpRow(`Shots, ${hockeyPerName(hockeyGame(g), n)}${n <= 3 ? ' period' : ''}`, A.by[i], H.by[i], { sub:true })).join('');
}
/* Penalties and power plays, worked out from the play-by-play. ESPN marks each penalty play with its length and
   type (Minor, Major, Misconduct...) and credits it to the penalized team. Minors end early on a power-play goal;
   penalties to both teams at the same moment cancel out for strength; misconducts don't affect strength. */
function nhlGameNow(g){
  if (g.state !== 'in') return g.state === 'post' ? Infinity : 0;
  const per = g.comp.status?.period || 1, left = mins(g.comp.status?.displayClock) ?? 0;
  const len = per >= 4 && !hockeyGame(g)?.postseason ? 5 : 20;
  return (per >= 4 ? 60 + (per - 4) * len : (per - 1) * 20) + (len - left);
}
function nhlPenaltyState(g){
  const plays = nhlRegPlays(g);
  const pens = plays.filter(p => p.penalty).map(p => {
    const { min:m, kind } = p.penalty, t = p.t;
    return { p, id:p.id, team:p.team, t, m, kind, end:t + m, strength:!/misconduct/i.test(kind) && m > 0, coincident:false,
             who:p.players[0]?.name || p.players[0]?.short || '' };
  });
  // same-moment penalties of equal length to both teams cancel out (no power play)
  const byT = {};
  for (const x of pens) if (x.strength) (byT[x.t.toFixed(3)] ||= []).push(x);
  for (const group of Object.values(byT)) {
    const sides = [...new Set(group.map(x => x.team))];
    if (sides.length < 2) continue;
    for (const x of group.filter(y => y.team === sides[0])) {
      const match = group.find(y => y.team === sides[1] && y.m === x.m && !y.coincident);
      if (match) { x.coincident = match.coincident = true; }
    }
  }
  const active = (t, list = pens) => list.filter(x => x.strength && !x.coincident && x.t <= t && t < x.end);
  // a power-play goal releases the shorthanded team's earliest-ending minor (half of a double minor)
  for (const goal of plays.filter(p => p.scoring)) {
    const t = goal.t, scorer = goal.team;
    const on = active(t), mine = on.filter(x => x.team === scorer).length, theirs = on.filter(x => x.team !== scorer);
    // the PWHL's jailbreak: a shorthanded goal releases the scoring team's
    const jailbreak = theirs.length < mine && leagueOf(g.league).jailbreak;
    if (theirs.length <= mine && !jailbreak) continue;
    const minor = (jailbreak ? on.filter(x => x.team === scorer) : theirs).filter(x => x.m === 2 || x.m === 4).sort((a, b) => a.end - b.end)[0];
    if (minor) minor.end = minor.m === 4 && minor.end - t > 2 ? t + 2 : t;
  }
  const now = nhlGameNow(g);
  return { pens, now, active:active(now), activeAt:t => active(t), inBox:pens.filter(x => x.t <= now && now < x.end) };
}
function nhlManpower(g){
  const st = nhlPenaltyState(g);
  const sides = nhlSides(g).map(team => ({ team, penalties:st.active.filter(x => x.team === team.id) }));
  const ot = (g.comp.status?.period || 1) >= 4 && !hockeyGame(g)?.postseason;
  const skaters = Object.fromEntries(sides.map(({ team, penalties }, i) => {
    const against = penalties.length, opposite = sides[1 - i]?.penalties.length || 0;
    // Regular-season OT keeps both teams at three or more skaters by adding to the advantaged side.
    const n = ot ? 3 + Math.min(2, Math.max(0, opposite - against)) : 5 - Math.min(2, against);
    return [team.id, n];
  }));
  return { sides, skaters, now:st.now };
}
function nhlPowerPlay(g){
  if (g.state !== 'in') return null;
  const { sides:[a, b], skaters, now } = nhlManpower(g);
  if (!a || !b || a.penalties.length === b.penalties.length) return null;
  const [up, down] = a.penalties.length < b.penalties.length ? [a, b] : [b, a];
  const pp = up.team, sh = down.team, end = Math.min(...down.penalties.map(x => x.end));
  return { pp, sh, strength:`${skaters[pp.id]}-on-${skaters[sh.id]}`, left:Math.max(0, end - now) };
}
// ESPN can list a relief goalie on the ice before his box score line arrives. Require a full group
// of known skaters plus an extra attacker for the current strength before calling the net empty.
function nhlEmptyNets(g){
  if (g.state !== 'in') return [];
  const m = hockeyGame(g);
  if (!m || (!m.postseason && m.period >= 5)) return [];
  // the PWHL's Game Center logs a goalie leaving and coming back
  if (g.hockeyPlays) return nhlSides(g).filter(t => m.plays.findLast(p => p.net && p.team === t.id)?.net === 'empty');
  if (!Object.keys(m.onIce).length) return [];
  let normal;
  return nhlSides(g).filter(t => {
    const ids = [...new Set(m.onIce[t.id] || [])];
    if (ids.length < 4 || ids.length > 6) return false;
    const skaters = new Set((m.skaters[t.id] || []).filter(x => x.pos !== 'G').map(x => x.id));
    const goalies = new Set((m.goalies[t.id] || []).map(x => x.id));
    if (!ids.every(id => skaters.has(id) && !goalies.has(id))) return false;
    if (ids.length === 6) return true;
    normal ||= nhlManpower(g).skaters;
    return ids.length === normal[t.id] + 1;
  });
}
function nhlEmptyNetBadge(g){
  return nhlEmptyNets(g).map(t => `<div><span class="ppbar" style="color:var(--live);background:color-mix(in srgb,var(--live) 14%,transparent)">${esc(t.abbr)} net empty · extra attacker</span></div>`).join('');
}
function nhlPPBadge(g){
  const pp = nhlPowerPlay(g);
  if (!pp) return '';
  const a = g.nx?.teamStats?.[pp.pp.id]?.powerPlayPct, tn = nhlPPTonight(g, pp.pp.id);
  return `<div><span class="ppbar"><span class="pprow">${esc(pp.pp.abbr)} power play</span> <span class="pprow">${esc(pp.strength)} (${esc(mmss(pp.left))})</span></span></div>
    <div class="small" style="margin-top:4px">${a ? `<div>PP% ${esc(a.v)}${a.rank ? ` (${esc(String(a.rank).replace(/^Tied-/, 'T-'))})` : ''}</div>` : ''}<div>${tn.goals}/${tn.opps} tonight</div></div>`;
}
function nhlPenaltyBox(g){
  if (g.state !== 'in') return '';
  const st = nhlPenaltyState(g), pp = nhlPowerPlay(g);
  if (!st.inBox.length) return ''; // only while someone is serving a penalty
  // Only who's in the box, soonest out first, each with the team's logo (a team with nobody in the box isn't listed)
  const list = [...st.inBox].sort((a, b) => a.end - b.end);
  const team = id => nhlSides(g).find(t => t.id === id);
  const rows = list.map(x => `<li><div class="top">${img(logoOf(team(x.team)?.team), 'logo', team(x.team)?.abbr)}<span class="nm">${esc(x.who)}</span><span class="small">${esc(hockeyPenLabel(x.p.penalty))}</span><span class="num" style="margin-left:auto"><b>${esc(mmss(x.end - st.now))}</b></span></div>
      ${x.coincident ? '<div class="meta">Matching penalties, no power play</div>' : !x.strength ? '<div class="meta">Misconduct, team not shorthanded</div>' : ''}</li>`).join('');
  return `<div class="box"><h3>Penalty box <span class="sub">${pp ? `${esc(pp.pp.abbr)} PP · ${esc(pp.strength)} · ${esc(mmss(pp.left))} left` : 'even strength'}</span></h3>${pp ? nhlSpecialTeams(g, pp) : ''}<ul class="pvl penbox">${rows}</ul>
    <div class="note">Times are estimated from the play-by-play.</div></div>`;
}
// Season power play (team on it) and penalty kill (team killing it), with NHL ranks, plus the power play tonight
function nhlPPTonight(g, tid){
  const st = Object.fromEntries((orderedTeams(g).find(t => String(t?.team?.id) === tid)?.statistics || []).map(x => [x.name, x.displayValue]));
  return { goals:Number(st.powerPlayGoals) || 0, opps:Number(st.powerPlayOpportunities) || 0 };
}
function nhlSpecialTeams(g, pp){
  const T = g.nx?.teamStats || {}, a = T[pp.pp.id] || {}, b = T[pp.sh.id] || {};
  const rk = x => x?.rank ? ` (${x.rank.replace(/^Tied-/, 'T-')})` : '';
  const tn = nhlPPTonight(g, pp.pp.id);
  const parts = [
    a.powerPlayPct ? `<b>${esc(pp.pp.abbr)} PP%</b> ${esc(a.powerPlayPct.v)}${esc(rk(a.powerPlayPct))}` : '',
    b.penaltyKillPct ? `<b>${esc(pp.sh.abbr)} PK%</b> ${esc(b.penaltyKillPct.v)}${esc(rk(b.penaltyKillPct))}` : '',
    `<b>Tonight</b> ${tn.goals}/${tn.opps}`,
  ].filter(Boolean);
  return `<div class="pvl" style="margin:0 0 10px"><div class="meta" style="font-size:14px;color:var(--text)">${parts.join(' · ')}</div></div>`;
}
const NHL_STARS = [['firstStar', '1st'], ['secondStar', '2nd'], ['thirdStar', '3rd']];
function nhlStarMap(g){
  return Object.fromEntries((hockeyGame(g)?.stars || []).map(x => [x.id, { n:x.n, label:NHL_STARS[x.n - 1][1] }]));
}
// Tonight's line for a player, from the box score
function nhlBoxLine(g, aid){
  const r = hockeyLine(hockeyGame(g), aid);
  if (!r) return '';
  if (r.goalie) return `${r.sv ?? ''} saves on ${r.sa ?? ''} shots (${r.svPct == null ? '' : r.svPct.toFixed(3).replace(/^0/, '')})`;
  return [r.g ? `${r.g} G` : '', r.a ? `${r.a} A` : '', `${r.sog || 0} shots`, r.pm != null ? `${r.pm} +/-` : '', `${r.toi} TOI`].filter(Boolean).join(', ');
}
function nhlThreeStars(g){
  if (g.state !== 'post') return '';
  const m = hockeyGame(g), stars = m?.stars || [];
  if (!stars.length) return '';
  const { win:w, loss:l } = m.decision;
  return `<div class="box"><h3>Three stars</h3><ul class="pvl">${stars.map(x => `<li><div class="top"><span class="star star3">${'★'.repeat(x.n)}</span>
      <span class="small" style="display:inline-block;flex:none;width:4.2em">${esc(NHL_STARS[x.n - 1][1])} star</span>${img(teamLogoById(g, x.team), 'logo', '')}<span class="nm">${playerLink('nhl', x.id, esc(x.name))}</span></div>
      <div class="meta">${esc(nhlBoxLine(g, x.id))}</div></li>`).join('')}</ul>
    ${w || l ? `<div class="note">${w ? `Win: ${esc(w.name)}` : ''}${w && l ? ' · ' : ''}${l ? `Loss: ${esc(l.name)}` : ''}</div>` : ''}</div>`;
}
function nhlPenaltySummary(g){
  const { pens } = nhlPenaltyState(g);
  if (!pens.length) return '';
  const m = hockeyGame(g);
  const items = pens.map(x => `<li><span class="clk">${esc(hockeyClk(m, x.p))}</span>${img(teamLogoById(g, x.team), '', '')}<span class="txt"><span class="penl">${esc(hockeyPenLabel(x.p.penalty))}</span>${esc(x.p.text)}</span><span class="scr"></span></li>`).join('');
  const tot = nhlSides(g).map(t => `${t.abbr} ${pens.filter(x => x.team === t.id).reduce((s2, x) => s2 + x.m, 0)} PIM`).join(' · ');
  return `<div class="box"><h3>Penalties <span class="sub">${esc(tot)}</span></h3><ul class="plays">${items}</ul></div>`;
}
// Minutes from "mm:ss"
const mins = v => { const [m, s] = String(v || '').split(':').map(Number); return isNaN(m) ? null : m + (s || 0) / 60; };
const mmss = m => `${Math.floor(m)}:${String(Math.round((m % 1) * 60)).padStart(2, '0')}`.replace(/:60$/, ':59');
// Live: goals in a row, shots on goal in a row (ahead of the 10-minute attempt share, which it would repeat), and a
// team without a shot on goal for a while
function nhlRuns(g){
  if (g.state !== 'in') return [];
  const plays = nhlRegPlays(g), sides = nhlSides(g), out = [];
  if (!plays.length) return out;
  const now = Math.max(...plays.map(p => p.t)), ab = id => sides.find(t => t.id === id)?.abbr || '';
  const goals = plays.filter(p => p.scoring), shots = plays.filter(hockeyOnGoal);
  const streak = list => { const t = list.at(-1)?.team; let n = 0; for (let k = list.length - 1; k >= 0 && list[k].team === t; k--) n++; return [t, n]; };
  const [gt, gn] = streak(goals), [st, sn] = streak(shots);
  if (gn >= 3) out.push({ teamId:gt, score:4 + gn, who:'run', positive:true, text:`${ab(gt)} has scored ${gn} straight goals.` });
  if (sn >= 8) out.push({ teamId:st, score:5 + (sn - 8) / 2, who:'momentum', positive:true, text:`${ab(st)} has the last ${sn} shots on goal.` });
  // (no shots at all in the plays means the feed has none to give, not that nobody has shot)
  if (shots.length) for (const t of sides) {
    const gap = now - (shots.filter(p => p.team === t.id).at(-1)?.t ?? 0);
    if (gap >= 8) out.push({ teamId:t.id, score:3 + (gap - 8) / 3, who:'dry' + t.id, positive:false, text:`${t.abbr} hasn't had a shot on goal in ${mmss(gap)}.` });
  }
  return out;
}
function nhlInsights(g){
  if (g.state === 'pre') return '';
  const plays = nhlRegPlays(g), sides = nhlSides(g);
  if (!plays.length) return '';
  // shot attempts (blocked ones too) and shots on goal, by the shooting team
  const attemptBy = p => hockeyAttempt(p) ? p.team : null;
  const count = (list, f) => Object.fromEntries(sides.map(t => [t.id, list.filter(p => f(p) === t.id).length]));
  const att = count(plays, attemptBy);
  const sog = count(plays, p => hockeyOnGoal(p) ? p.team : null);
  const now = Math.max(...plays.map(p => p.t));
  const recent = plays.filter(p => p.t >= now - 10);
  const att10 = count(recent, attemptBy);
  const [A, H] = sides, ab = t => t.abbr;
  const lead = (m, label, min = 0) => {
    const a = m[A.id], h = m[H.id];
    if (a + h < min || a === h) return null;
    const [w, l] = a > h ? [A, H] : [H, A];
    return { w, l, wv:Math.max(a, h), lv:Math.min(a, h), share:Math.max(a, h) / (a + h), label };
  };
  const out = [], add = (teamId, score, who, text, positive = true) => out.push({ teamId, score, who, text, positive });
  const sc = Object.fromEntries(sides.map(t => [t.id, Number(scoreOf(g.byId(t.id)?.score)) || 0])); // by team id (sides are my team first)
  // who's carrying play: shot attempts at even strength, adjusted for score (falls back to all attempts early on)
  const chs = nhlChances(g), evA = chs.by[A.id], evH = chs.by[H.id];
  if (evA && evH && evA.evAtt + evH.evAtt >= 15) {
    const sh = evA.evAdj / (evA.evAdj + evH.evAdj), [w, l, ws, wr, lr] = sh >= .5 ? [A, H, sh, evA.evAtt, evH.evAtt] : [H, A, 1 - sh, evH.evAtt, evA.evAtt];
    if (ws >= .55) add(w.id, 3 + (ws - .55) * 20, 'possession', `At even strength, ${ab(w)} has ${Math.round(ws * 100)}% of the shot attempts, adjusted for score (${wr}–${lr} before adjusting).`);
  } else {
    const a1 = lead(att, 'shot attempts', 10);
    if (a1 && a1.share >= .55) add(a1.w.id, 2.5 + (a1.share - .55) * 20, 'possession', `${ab(a1.w)} is out-attempting ${ab(a1.l)} ${a1.wv}–${a1.lv} (${Math.round(a1.share * 100)}% of shot attempts).`);
  }
  const leakyGoalie = {}; // shooting team → the goalie whose "allowed more than expected" line was added against it
  for (const r of chs.goalies) {
    const v = r.xga - r.ga, t = sides.find(x => x.id === r.team);
    if (!t || r.faced < 10) continue;
    if (v >= 1.5) add(t.id, 3.5 + v, 'g' + r.id, `${r.name} (${ab(t)}) is stealing goals: ${fmtGsax(v)} saved above expected (${r.ga} allowed on ${r.xga.toFixed(1)} xG).`);
    else if (v <= -1.5) {
      add(t.id, 3.5 - v, 'g' + r.id, `${r.name} (${ab(t)}) has allowed ${Math.abs(v).toFixed(1)} more than expected (${r.ga} on ${r.xga.toFixed(1)} xG).`, false);
      leakyGoalie[sides.find(x => x.id !== r.team)?.id] = r;
    }
  }
  const s1 = lead(sog, 'shots', 8);
  if (s1 && sc[s1.w.id] < sc[s1.l.id]) add(s1.w.id, 2.5, 'shots', `${ab(s1.w)} trails on the scoreboard but leads in shots on goal, ${s1.wv}–${s1.lv}.`);
  // shot quality: expected goals (and who's beating them), then high-danger chances
  const ch = nhlChances(g), xg = Object.fromEntries(sides.map(t => [t.id, ch.by[t.id]?.xg || 0])), hd = Object.fromEntries(sides.map(t => [t.id, ch.by[t.id]?.hd || 0]));
  const xl = sides[0] && sides[1] && Math.abs(xg[A.id] - xg[H.id]) >= 0.6 ? (xg[A.id] > xg[H.id] ? [A, H] : [H, A]) : null;
  if (xl) add(xl[0].id, (sc[xl[0].id] < sc[xl[1].id] ? 4 : 3) + Math.abs(xg[A.id] - xg[H.id]), 'xg', sc[xl[0].id] < sc[xl[1].id]
    ? `${ab(xl[0])} is getting the better chances but trails: ${xg[xl[0].id].toFixed(1)}–${xg[xl[1].id].toFixed(1)} in expected goals.`
    : `${ab(xl[0])} leads ${xg[xl[0].id].toFixed(1)}–${xg[xl[1].id].toFixed(1)} in expected goals.`);
  // finishing: goals with a goalie in net against the expected goals on those same shots
  for (const t of sides) {
    const gl = ch.by[t.id]?.goals || 0, d = gl - xg[t.id];
    // the same story as the other goalie's "allowed more than expected" when he faced all of those shots; it differs
    // after a goalie change, when the finishing spans both goalies
    const r = leakyGoalie[t.id];
    if (r && r.ga === gl && Math.abs(r.xga - xg[t.id]) < 0.05) continue;
    if (d >= 1.5 && gl >= 3) add(t.id, 3 + d, 'finish' + t.id, `${ab(t)} is finishing well: ${gl} goals${gl < sc[t.id] ? ' (not counting empty-net goals)' : ''} on ${xg[t.id].toFixed(1)} expected.`);
  }
  const hl2 = lead(hd, 'high-danger chances', 5);
  if (hl2 && hl2.wv - hl2.lv >= 4) add(hl2.w.id, 2.5 + (hl2.wv - hl2.lv) / 4, 'hd', `${ab(hl2.w)} has the better looks: ${hl2.wv}–${hl2.lv} in high-danger chances.`);
  out.push(...nhlRuns(g));
  const r10 = lead(att10, 'recent', 5), streaking = out.some(f => f.who === 'momentum'); // a shot streak says it better
  if (g.state === 'in' && !streaking && r10 && r10.share >= .65) add(r10.w.id, 3 + (r10.share - .65) * 10, 'momentum', `Momentum: ${ab(r10.w)} has ${r10.wv} of the ${r10.wv + r10.lv} shot attempts in the last 10 minutes of play.`);
  // power play, faceoffs, hits from the team box score
  const m = hockeyGame(g), ts = tid => hockeyTeam(m, tid)?.stats || {};
  // power play: only when it stands out (2+ goals, or 0 for 4 or more)
  for (const t of sides) {
    const s2 = ts(t.id), opp = Number(s2.powerPlayOpportunities) || 0, ppg = Number(s2.powerPlayGoals) || 0;
    if (ppg >= 2) add(t.id, 3 + (ppg - 2), 'pp' + t.id, `${ab(t)}'s power play is clicking: ${ppg} for ${opp}.`);
    else if (opp >= 4 && !ppg) add(t.id, 2 + (opp - 4) * .3, 'pp' + t.id, `${ab(t)} is 0 for ${opp} on the power play.`, false);
  }
  const fo = sides.map(t => [t, Number(ts(t.id).faceoffPercent)]).filter(([, v]) => !isNaN(v)).sort((a, b) => b[1] - a[1])[0];
  if (fo && fo[1] >= 58) add(fo[0].id, 1.5, 'fo', `${ab(fo[0])} is winning ${fo[1].toFixed(0)}% of faceoffs.`);
  const hits = Object.fromEntries(sides.map(t => [t.id, Number(ts(t.id).hits) || 0]));
  const hl = lead(hits, 'hits', 15);
  if (hl && hl.wv - hl.lv >= 8) add(hl.w.id, 1.5, 'hits', `${ab(hl.w)} is the more physical team: ${hl.wv}–${hl.lv} in hits.`);
  // players: multi-point nights, shot leaders, goalies vs their season save %
  for (const tid of orderedPlayers(g).map(p => String(p.team?.id))) {
    const abbr = hockeyTeam(m, tid)?.abbr;
    for (const [list, goalie] of [[m.skaters[tid] || [], false], [m.goalies[tid] || [], true]]) {
      for (const a of list) {
        const nm = a.short || a.name, aid = a.id;
        if (goalie) {
          const sa = a.sa || 0, sv2 = a.sv || 0;
          if (sa < 10) continue;
          const season = (g.nx?.players[tid]?.goalkeeping || []).find(x => String(x.id) === aid);
          const seasonPct = season?.vals.savePct?.displayValue, pctValue = parseFloat(seasonPct);
          const diff = sv2 / sa - (pctValue > 1 ? pctValue / 100 : pctValue);
          const pct3 = (sv2 / sa).toFixed(3).replace(/^0/, '');
          // a save line matters when it's far from his season (GSAx covers the rest)
          const compared = Number.isFinite(diff);
          add(tid, compared ? 1 + Math.abs(diff) * 20 : 1, 'g' + aid,
            `${nm} (${abbr}) has stopped ${sv2} of ${sa}, ${pct3}${compared ? ` tonight vs ${seasonPct} this season` : ''}.`,
            compared && diff !== 0 ? diff > 0 : null);
          continue;
        }
        const g2 = a.g || 0, a2 = a.a || 0, sh = a.sog || 0;
        if (g2 + a2 >= 2) add(tid, g2 >= 3 ? 6 : 1.5 + g2 + (g2 + a2) / 2, aid,
          g2 >= 3 ? `${nm} (${abbr}) has a hat trick.` : `${nm} (${abbr}) has ${g2 + a2} points (${g2} G, ${a2} A).`);
        else if (sh >= 5) add(tid, 1 + sh / 5, aid, `${nm} (${abbr}) leads the way with ${sh} shots on goal.`);
      }
    }
  }
  return insightsBox(g, out, 'from the play-by-play and box score');
}
// Lines: sample who is on the ice at faceoffs (ESPN's core play-by-play has each play's personnel).
// Whether to look at the play-by-play for lines again: the first time after puck drop; every 30 seconds while live
// (past the faceoff cap, still for new goals); and once more after the final if a goal (an overtime winner, say)
// came after the last live look.
function nhlLinesDue(x, state, goalsSoFar, now = Date.now()){
  if (state === 'pre' || x.linesBusy) return false;
  if (state === 'post' && x.linesAt && Object.keys(x.lines.goals || {}).length < goalsSoFar) return true;
  return (x.lines.samples.length < 90 || state === 'in') && (!x.linesAt || (state === 'in' && now - x.linesAt > 30e3));
}
// Who was on the ice: { teamId: [athlete ids] } from a core play's personnel
async function nhlPersonnel(p){
  const pj = await getJSON(String(p.personnel.$ref).replace(/^http:/, 'https:'));
  const on = {};
  for (const c of pj.playPersonnel || []) {
    const tid = String(c.competitor?.$ref || '').match(/competitors\/(\d+)/)?.[1];
    if (tid) on[tid] = (c.entries || []).map(e => String(e.athlete?.$ref || '').match(/athletes\/(\d+)/)?.[1]).filter(Boolean);
  }
  return on;
}
async function nhlLoadLines(game, g){
  const x = game.nx, id = game.id;
  x.linesAt = Date.now();
  const goals = x.lines.goals ||= {};
  const room = 90 - Object.keys(x.lines.seen).length;
  // past the faceoff cap, look again only for a goal whose on-ice players aren't loaded yet
  const goalsSoFar = hockeyGoals(hockeyGame(g));
  if (room <= 0 && Object.keys(goals).length >= goalsSoFar) return;
  const d = await getJSON(`${NHL_CORE}/events/${id}/competitions/${id}/plays?limit=1000`);
  // every goal's skaters, for each line's goals for and against (goals aren't capped: there are only a few)
  await runPool((d.items || []).filter(p => p.scoringPlay && !goals[p.id] && !/shootout/i.test(p.type?.text || '')), 4, async p => {
    // a goal without personnel is still recorded (with nobody on the ice) so it isn't asked for again
    goals[p.id] = { team:String(p.team?.$ref || '').match(/teams\/(\d+)/)?.[1] || '', strength:p.strength?.abbreviation,
      on:p.personnel?.$ref ? await nhlPersonnel(p) : {} };
  });
  if (room <= 0) return;
  const fos = (d.items || []).filter(p => /face ?off/i.test(p.type?.text || '') && p.personnel?.$ref && !x.lines.seen[p.id]);
  await runPool(fos.slice(-room), 6, async p => {
    const sample = await nhlPersonnel(p);
    Object.defineProperty(sample, 'play', { value:String(p.id) }); // which faceoff, for its zone (not a team key)
    x.lines.samples.push(sample);
    x.lines.seen[p.id] = true;
  });
}
// A player's position for lines: season stats, else tonight's roster (ESPN position id)
function nhlLinePos(g, team, id){
  const x = g.nx;
  if (nhlPlayer(g, team, id)?.p?.pos) return nhlPlayer(g, team, id).p.pos;
  const e = (x?.roster[team] || []).find(r => String(r.playerId) === String(id));
  return e ? nhlRosterPos(g, team, e) : '';
}
// Only use complete personnel with a goalie. An extra attacker can otherwise look like a power play.
function nhlUnitSkaters(g, team, ids){
  const players = [...new Set(ids || [])].map(id => ({ id, pos:nhlLinePos(g, team, id) }));
  if (players.some(p => !p.pos) || players.filter(p => p.pos === 'G').length !== 1) return [];
  const skaters = players.filter(p => p.pos !== 'G');
  return skaters.length >= 3 && skaters.length <= 5 ? skaters : [];
}
/* Where each faceoff was: ESPN doesn't record it, so it comes from why play stopped. After a goal or the start of a
   period it's at center ice; after offside, in the neutral zone; after a penalty, in the penalized team's end; after an
   icing, in the icing team's end; otherwise where play stopped (ESPN gives stoppages a location; past a blue line, 25 feet
   from center, means that end). Returns the id of the team defending that end, or 'nz'. */
function nhlFaceoffZones(g){
  return nhlMemo(g, 'zones', 0, () => nhlFaceoffZonesFrom(g));
}
function nhlFaceoffZonesFrom(g){
  const plays = nhlRegPlays(g);
  const dirs = nhlChances(g).dir, sides = nhlSides(g), map = new Map();
  let loc = null, center = true, offside = false, penalized = null, icing = false;
  const defender = (x, per) => { // the team defending the end at x's side of center
    const attacker = sides.find(s2 => (dirs[`${s2.id}|${per}`] || 0) === Math.sign(x));
    return attacker ? sides.find(s2 => s2.id !== attacker.id)?.id || null : null;
  };
  for (const p of plays) {
    if (p.kind === 'faceoff') {
      let zone = 'nz';
      if (center || offside) zone = 'nz';
      else if (penalized) zone = penalized;
      // icing: always back in the icing team's end, the half it shot from, even from the neutral zone
      else if (loc && (icing ? loc.x !== 0 : Math.abs(loc.x) > 25)) zone = defender(loc.x, loc.per) || 'nz';
      map.set(p.id, zone);
      loc = null; center = false; offside = false; penalized = null; icing = false;
      continue;
    }
    const why = `${p.label} ${p.text}`;
    if (p.kind === 'goal' || p.kind === 'period-start') center = true;
    if (/off-?side/i.test(why)) offside = true;
    if (/icing/i.test(why)) icing = true;
    if (p.penalty) penalized = p.team || penalized;
    // a TV timeout is logged with its own spot (by the benches): where play stopped is the stoppage before it
    if (p.x != null && Math.abs(p.x) <= 100 && !/tv timeout/i.test(why)) loc = { x:p.x, per:p.period };
  }
  return map;
}
function nhlLines(g, tid, zoneOf){
  const x = g.nx;
  if (!x?.lines.samples.length || !x.playersDone) return null;
  const F = {}, D = {}, PP = {}, PK = {}, ZF = {}, ZD = {};
  let n = 0;
  const zoneAdd = (m, k, z) => { const r = m[k] ||= { oz:0, dz:0, nz:0 }; r[z === 'nz' ? 'nz' : z === tid ? 'dz' : 'oz']++; };
  for (const smp of x.lines.samples) {
    const opp = Object.keys(smp).find(k => k !== tid);
    const mine = nhlUnitSkaters(g, tid, smp[tid]), theirN = nhlUnitSkaters(g, opp, smp[opp]).length;
    if (!mine.length || !theirN) continue;
    const f = mine.filter(p => /^(C|LW|RW|F|W)$/.test(p.pos)).map(p => p.id).sort();
    const d = mine.filter(p => p.pos === 'D').map(p => p.id).sort();
    if (mine.length !== f.length + d.length) continue;
    if (f.length === 3 && d.length === 2 && theirN === 5) { // five-on-five
      F[f] = (F[f] || 0) + 1; D[d] = (D[d] || 0) + 1; n++;
      const z = zoneOf?.(smp.play);
      if (z) { zoneAdd(ZF, String(f), z); zoneAdd(ZD, String(d), z); }
    }
    else if (mine.length === 5 && theirN === 4) { const k = [...f, ...d]; PP[k] = (PP[k] || 0) + 1; }  // on the power play
    else if (mine.length === 4 && theirN === 5) { const k = [...f, ...d]; PK[k] = (PK[k] || 0) + 1; }  // killing a penalty
  }
  const pick = (m, k, share = 0) => {
    const out = [];
    for (const [key, c] of Object.entries(m).sort((a, b) => b[1] - a[1])) {
      const ids = key.split(',');
      if (c < 2 || out.some(o => o.ids.filter(i => ids.includes(i)).length > share)) continue;
      out.push({ ids, c });
      if (out.length === k) break;
    }
    return out;
  };
  // special-teams units can share a player or two between the first and second unit
  const withZones = (list, Z) => list.map(u => ({ ...u, zones:Z[String(u.ids)] || null }));
  return { fwd:withZones(pick(F, 4), ZF), def:withZones(pick(D, 3), ZD), pp:pick(PP, 2, 2), pk:pick(PK, 2, 2), n };
}
/* Goals for and against by unit. Each goal goes to the one unit of each kind (forward line, defense pair,
   power-play unit, penalty-kill unit) with most of its players on the ice: a strict majority, and no tie, so a goal
   scored mid-change still lands on the line that was mostly out there. Credit depends on valid personnel and
   agreement with the goal's reported strength when available. Lines and pairs only take five-on-five goals. */
function nhlGoalCredit(g, tid, l){
  const credit = new Map(), units = [[l.fwd, 'ev'], [l.def, 'ev'], [l.pp, 'pp'], [l.pk, 'pk']];
  for (const gl of Object.values(g.nx?.lines.goals || {})) {
    const opp = Object.keys(gl.on).find(k => k !== tid);
    if (!gl.team || !opp || gl.team !== tid && gl.team !== opp) continue;
    const mine = nhlUnitSkaters(g, tid, gl.on[tid]), theirs = nhlUnitSkaters(g, opp, gl.on[opp]);
    if (!mine.length || !theirs.length) continue;
    const diff = mine.length - theirs.length;
    const kind = diff > 0 ? 'pp' : diff < 0 ? 'pk' : mine.length === 5 ? 'ev' : '';
    const goalDiff = gl.team === tid ? diff : -diff;
    const strength = goalDiff > 0 ? 'power-play' : goalDiff < 0 ? 'short-handed' : 'even-strength';
    if (!kind || (gl.strength && gl.strength !== strength)) continue;
    const on = new Set(mine.map(p => p.id));
    for (const [list, k] of units) {
      if (k !== kind || !list.length) continue;
      const scored = list.map(u => [u, u.ids.filter(i => on.has(i)).length]).sort((a, b) => b[1] - a[1]);
      const [best, n] = scored[0];
      if (n * 2 <= best.ids.length || scored[1]?.[1] === n) continue;
      const c = credit.get(best) || { gf:0, ga:0 };
      gl.team === tid ? c.gf++ : c.ga++;
      credit.set(best, c);
    }
  }
  return credit;
}
const nhlShort = (g, tid, id) => nhlPlayer(g, tid, id)?.p?.short || (g.nx?.roster[tid] || []).find(e => String(e.playerId) === String(id))?.displayName || '?';
function nhlLinesBox(g){
  const sides = nhlSides(g).sort((a, b) => isMine(g.league, b.id) - isMine(g.league, a.id));
  const zones = nhlFaceoffZones(g);
  const ls = sides.map(t => nhlLines(g, t.id, id => zones.get(String(id))));
  if (!ls.some(l => l && (l.fwd.length || l.def.length))) return g.nx?.linesBusy ? `<div class="note">Working out lines…</div>` : '';
  const credits = new Map(sides.map((t, i) => [t.id, ls[i] ? nhlGoalCredit(g, t.id, ls[i]) : new Map()]));
  const goals = (t, x) => { const r = credits.get(t.id).get(x) || { gf:0, ga:0 };
    return [r.gf ? `<span class="lgf">${r.gf} GF</span>` : '', r.ga ? `<span class="lga">${r.ga} GA</span>` : ''].filter(Boolean).join(' '); };
  // offensive-zone start share, of the faceoffs in either end (needs three or more)
  const ozText = x => { const z = x.zones; return z && z.oz + z.dz >= 3 ? `<span title="${z.oz} offensive-zone, ${z.dz} defensive-zone, ${z.nz} neutral-zone faceoffs">${Math.round(z.oz / (z.oz + z.dz) * 100)}% OZ</span>` : ''; };
  const body = (t, l) => !l || !(l.fwd.length || l.def.length) ? `<div class="empty">Not enough faceoffs yet.</div>` : `<ul class="pvl">${[
    ...l.fwd.map((x, i) => [`L${i + 1}`, x]), ...l.def.map((x, i) => [`D${i + 1}`, x]),
    ...l.pp.map((x, i) => [`PP${i + 1}`, x]), ...l.pk.map((x, i) => [`PK${i + 1}`, x])].map(([lab, x]) =>
    `<li class="lnrow"><span class="tagx">${lab}</span><span class="lnames">${x.ids.map(i => `<span>${esc(nhlShort(g, t.id, i))}</span>`).join(' – ')}</span><span class="lrk">${[goals(t, x), ozText(x), `${x.c} FO`].filter(Boolean).join(' · ')}</span></li>`).join('')}</ul>`;
  const total = Math.max(...ls.map(l => l?.n || 0));
  return `<div class="box"><h3>Lines tonight <span class="sub">${total} five-on-five faceoffs sampled</span></h3>
    <div class="two">${sides.map((t, i) => `<div><div class="teamhead" style="font-size:14px">${img(logoOf(t.team), 'logo')}${esc(t.name)}</div>${body(t, ls[i])}</div>`).join('')}</div>
    <div class="note">FO counts faceoffs together. OZ: share of its faceoffs in either end that were in the offensive zone, worked out from why play stopped (ESPN doesn't record where faceoffs are). GF/GA credits the closest matching unit with a majority of its players on the ice and both goalies in net. At five-on-five, a forward line and a defense pair can each get credit.</div></div>`;
}
// Players on the ice right now (live)
function nhlOnIce(g){
  const onIce = hockeyGame(g)?.onIce || {};
  if (g.state !== 'in' || !Object.keys(onIce).length) return '';
  const body = t => {
    const ids = [...(onIce[t.id] || [])];
    if (!ids.length) return `<div class="empty">–</div>`;
    const order = id => { const p = nhlPos(g, t.id, id); return p === 'G' ? 3 : p === 'D' ? 2 : 1; };
    return `<div class="small">${ids.sort((a, b) => order(a) - order(b)).map(id => `${esc(nhlShort(g, t.id, id))}${nhlPos(g, t.id, id) ? ` <span class="pos">${esc(nhlPos(g, t.id, id))}</span>` : ''}`).join(' · ')}</div>`;
  };
  const en = nhlEmptyNets(g);
  return `<div class="box"><h3>On the ice now${en.length ? ` <span class="sub">${esc(en.map(t => `${t.abbr} net empty`).join(' · '))}</span>` : ''}</h3>${twoCols(g, body)}</div>`;
}
// Career milestones within reach: games (every 100), goals (50), assists and points (100); goalies: games, wins (50), shutouts (10).
const NHL_MS = { skater:[['games', 'games', 100], ['goals', 'goals', 50], ['assists', 'assists', 100], ['points', 'points', 100]],
                 goalie:[['games', 'games', 100], ['wins', 'wins', 50], ['shutouts', 'shutouts', 10]] };
// Career milestones, counting this game: tonight's games played, goals, assists and points, and after the final a
// goalie's win (see hockeyDecision) and shutout, are added to the career totals (which are from before the game: see
// loadNhlExtra).
function nhlTonight(g){
  const out = {};
  if (g.state === 'pre') return out;
  const m = hockeyGame(g), d = hockeyDecision(m, g.state === 'post');
  for (const t of m?.teams || []) for (const [list, goalie] of [[m.skaters[t.id] || [], false], [m.goalies[t.id] || [], true]]) for (const a of list) {
    if (!a.toi || (goalie && !mins(a.toi))) continue; // no line yet, or a backup goalie who hasn't played
    const goals = a.g || 0, assists = a.a || 0;
    out[a.id] = { games:1, goals, assists, points:goals + assists, saves:a.sv || 0, shotsAgainst:a.sa || 0 };
    if (goalie && d) {
      // a shutout: the only goalie his team used, with no goals against in the box score (which leaves out the
      // shootout) and none in the plays either; a missing goals-against isn't one
      const alone = (m.goalies[t.id] || []).filter(x => mins(x.toi) > 0).length === 1;
      const against = m.plays.filter(p => !p.shootout && p.kind === 'goal' && p.team && p.team !== t.id).length;
      Object.assign(out[a.id], { wins:d.win?.id === a.id ? 1 : 0, shutouts:alone && a.ga === 0 && !against ? 1 : 0 });
    }
  }
  return out;
}
function nhlMilestoneList(g){
  const x = g.nx, out = [];
  if (!x?.playersDone) return out;
  const tonight = nhlTonight(g), pre = g.state === 'pre', post = g.state === 'post';
  for (const t of nhlSides(g)) {
    const P = x.players[t.id] || {}, outIds = nhlOutIds(g, t.id);
    const scratchIds = new Set(nhlScratches(g, t.id).map(e => String(e.playerId))), hurtIds = new Set(nhlInjuries(g, t.id).map(i => String(i.athlete?.id)));
    for (const [rows, goalie] of [[P.team || [], false], [P.goalkeeping || [], true]]) for (const p of rows) {
      const car = x.career[p.id];
      if (!car) continue;
      const gp = Number(p.vals.games?.value) || 0, tn = tonight[String(p.id)];
      const playing = pre ? !outIds.has(String(p.id)) && !goalie : !!tn; // pregame: dressed skaters (the starting goalie isn't known)
      for (const [k, label, step] of NHL_MS[goalie ? 'goalie' : 'skater']) {
        const base = Number(car[k]);
        if (!isFinite(base)) continue;
        const one = label.replace(/s$/, ''), mine = isMine('nhl', t.id);
        if (k === 'games') {
          const nth = base + 1; // tonight's game number for someone playing
          if (playing && nth % step === 0) { out.push({ team:t, p, mine, now:true, games:0, text:pre ? `Would play his ${ordinal(nth)} career game tonight` : `${post ? 'Played' : 'Playing'} his ${ordinal(nth)} career game tonight` }); continue; }
          const from = playing && !pre ? nth : base, next = (Math.floor(from / step) + 1) * step, need = next - from;
          if (need > MILESTONE_GAMES) continue;
          // Not playing tonight: say why when the lineup or injury report does, so "1 game from" doesn't read as tonight
          const id = String(p.id), why = playing ? '' : scratchIds.has(id) ? 'Scratched tonight' : hurtIds.has(id) ? 'Out tonight' : '';
          out.push({ team:t, p, mine, games:need, text:playing && !pre
            ? `${post ? 'Played' : 'Playing'} his ${ordinal(nth)} career game tonight · ${need === 1 ? `${ordinal(next)} is his next game` : `${need} more to ${next}`}`
            : `${why ? `${why} · ` : ''}${need} game${need === 1 ? '' : 's'} from ${next} career games` });
          continue;
        }
        const add = tn?.[k] || 0, now = base + add;
        if (add && Math.floor(now / step) > Math.floor(base / step)) {
          const hit = Math.floor(now / step) * step;
          out.push({ team:t, p, mine, now:true, games:0, text:`Reached ${hit} career ${label} tonight` });
          continue;
        }
        const next = (Math.floor(now / step) + 1) * step, need = next - now;
        const rate = gp >= 5 ? (Number(p.vals[k]?.value) || 0) / gp : 0;
        if (!rate) continue;
        const games = Math.ceil(need / rate);
        if (games > MILESTONE_GAMES) continue;
        out.push({ team:t, p, mine, games, text:`${need} ${need === 1 ? one : label} from ${next} career ${label}${add ? ` (${add} tonight)` : ''} · about ${games} game${games === 1 ? '' : 's'} at this season's pace` });
      }
    }
  }
  // my team first, then milestones reached tonight, then the closest
  return out.map(m => ({ ...m, name:m.p.name, pos:m.p.pos })).sort((a, b) => b.mine - a.mine || (b.now ? 1 : 0) - (a.now ? 1 : 0) || a.games - b.games);
}
function nhlMilestones(g){
  const x = g.nx;
  const list = nhlMilestoneList(g);
  if (!list.length) return x?.careerDone ? `<div class="box"><h3>Milestones</h3><div class="empty">No career milestones within ${MILESTONE_GAMES} games.</div></div>`
    : g.state === 'pre' ? `<div class="box"><h3>Milestones</h3><div class="empty">Checking career totals…</div></div>` : '';
  return `<div class="box"><h3>Milestones <span class="sub">${g.state === 'pre' ? `within about ${MILESTONE_GAMES} games` : "counting tonight's game"}</span></h3><ul class="pvl">${list.map(m =>
    `<li><div class="top">${img(logoOf(m.team.team), 'logo', '')}<span class="nm">${esc(m.name)}</span><span class="small">${esc(m.pos || '')}</span>${m.now ? '<span class="tagx hot">Tonight</span>' : ''}</div><div class="meta">${esc(m.text)}</div></li>`).join('')}</ul></div>`;
}
