/* ---------- Hockey game model ----------
   One shape for a hockey game, whatever the source. Adapters turn a provider's reply into it (ESPN's game summary
   for the NHL here; HockeyTech's feeds for the PWHL to follow), and hockey features read the model instead of the
   provider's structures. Plain data, no HTML, no globals: the same input always gives the same model.

   HockeyGame {
     source:'espn', postseason:bool,
     period                                the period the game is in or ended in: the status's, or the line score's
                                           length (null if unknown)
     teams:[{ id, abbr, name, side:'away'|'home', score, stats:{ shotsTotal, hits, powerPlayGoals, ... } }]  (away first)
     plays:[HockeyPlay]                    in game order
     skaters:{ [teamId]:[{ id, name, short, pos, jersey, g, a, pts, sog, pm, toi, ppToi, shToi, evToi, shifts,
                            hits, blocks, fow, fol, pim, giveaways, takeaways }] }
     goalies:{ [teamId]:[{ id, name, short, jersey, ga, sa, sv, svPct, toi, ppSv, shSv, evSv }] }
     onIce:{ [teamId]:[athleteId] }        who's on the ice now (live games; empty when the source doesn't say)
     stars:[{ n:1|2|3, id, name, team }]   three stars, when named
     decision:{ win:{ id, name }|null, loss:{ id, name }|null }
   }
   HockeyPlay {
     id, seq, kind,                        kind: goal shot miss block faceoff hit giveaway takeaway penalty stoppage
                                           period-start period-end shootout-end game-end other
     period, periodType:'reg'|'ot'|'so'|null, clock ('m:ss' elapsed in the period), t (game minutes elapsed),
                                           period and clock are null when the feed omits them or gives invalid values
     team,                                 the team that made the play: the shooter's on every attempt (a blocked shot
                                           too), the penalized team, the faceoff winner's, the hitter's
     blockedBy,                            a blocked shot: the blocking team
     players:[{ id, name, short, role }]   roles: scorer assist shooter goalie blocker winner loser hitter hit giver
                                           taker penalized drawnBy
     x, y, located,                        rink feet from center ice (goal lines at x = ±89); located: usable for shot maps
     strength:'ev'|'pp'|'sh'|'en'|null,    as the source labels the play (for goals, from the scorer's side)
     emptyNet:bool, shotType:'wrist'|'snap'|'slap'|'backhand'|'tip'|'wrap'|'deflection'|null,
     penalty:{ min, kind, name }|null,     kind: Minor, Major, Misconduct, Bench...
     scoring:bool, score:{ away, home },   running score after the play, null for an unknown score on either side
                                           (shootout plays keep the game score)
     shootout:bool, text,
     label,                                the source's own name for the play type ("Face Off", "Tripping"), for display
     review:{ by, reason, call, video }|null  a challenge or video review (a stoppage): by 'away'|'home'|'league'|null,
                                           reason ('off-side', 'goal interference'…), call 'goal'|'no goal' after the
                                           review (null when the source doesn't say: a video review); see hockeyReviews
   } */

// Game minutes elapsed when a play happened: periods are 20 minutes and the clock counts up within each. A
// regular-season shootout comes after 5 minutes of overtime and takes no game time: its plays are at 65:00.
const hockeyClockMins = v => { const [m, s] = String(v || '0:00').split(':').map(Number); return (m || 0) + (s || 0) / 60; };
const hockeyElapsed = (period, clock, shootout = false) => shootout ? 65 : (Math.max(1, period || 1) - 1) * 20 + hockeyClockMins(clock);
const HOCKEY_SHOT_TYPES = [['tip', /tip-in|tipped/i], ['deflection', /deflect/i], ['wrap', /wrap-?around/i], ['backhand', /backhand/i],
  ['slap', /slap shot/i], ['snap', /snap shot/i], ['wrist', /wrist shot/i]];
const hockeyShotType = text => HOCKEY_SHOT_TYPES.find(([, re]) => re.test(text || ''))?.[0] || null;
const HOCKEY_STRENGTH = { 'even-strength':'ev', 'power-play':'pp', 'short-handed':'sh', 'empty-net':'en' };
const hockeyNum = v => v == null || v === '' || v === '--' || isNaN(Number(v)) ? null : Number(v);

/* ---------- ESPN adapter ---------- */
// ESPN logs a coach's challenge, a league review and a video review as a stoppage: "Challenge Vis - goal interference -
// no goal", "Challenge Hm - off-side - goal", "Challenge League - missed stoppage - no goal", "Video Review",
// "On-Ice Official Video Review". An overturned goal is taken out of the plays; one that stands stays in at the same time.
const ESPN_REVIEW_BY = { vis:'away', visitor:'away', away:'away', hm:'home', home:'home', league:'league' };
function espnHockeyReview(text){
  const t = String(text || '').trim(), c = t.match(/^Challenge\s+(\w+)\s+-\s+(.+?)\s+-\s+(no goal|goal)$/i);
  if (c) return { by:ESPN_REVIEW_BY[c[1].toLowerCase()] || null, reason:c[2].toLowerCase(), call:c[3].toLowerCase(), video:false };
  if (/^(?:on-ice official )?video review$/i.test(t)) return { by:null, reason:'', call:null, video:true };
  return null;
}
const ESPN_HOCKEY_KIND = { goal:'goal', 'shot-on-goal':'shot', 'shot-missed':'miss', 'shot-blocked':'block', faceoff:'faceoff', hit:'hit',
  giveaway:'giveaway', takeaway:'takeaway', stoppage:'stoppage', 'period-start':'period-start', 'period-end':'period-end', 'shootout-end':'shootout-end' };
const ESPN_HOCKEY_TEXT = { Goal:'goal', Shot:'shot', Missed:'miss', Blocked:'block', 'Face Off':'faceoff', Hit:'hit', Giveaway:'giveaway',
  Takeaway:'takeaway', Stoppage:'stoppage', 'Period Start':'period-start', 'Period End':'period-end', 'Shootout End':'shootout-end', 'End of Game':'game-end' };
// ESPN's participant types by play kind; untyped entries are filled by position (the second on a penalty drew it, and
// so on)
const ESPN_HOCKEY_ROLE = { scorer:'scorer', assister:'assist', shooter:'shooter', saver:'goalie', defender:'blocker', 'face-off-winner':'winner',
  'hit-credited':'hitter', hitted:'hit', giver:'giver', taker:'taker' };
const ESPN_HOCKEY_UNTYPED = { miss:'goalie', faceoff:'loser', penalty:['penalized', 'drawnBy'] };
function espnHockeyKind(p){
  if (p.type?.penaltyMinutes != null) return 'penalty';
  return ESPN_HOCKEY_KIND[p.type?.abbreviation] || ESPN_HOCKEY_TEXT[p.type?.text] || 'other';
}
function espnHockeyPlay(p, i, ctx){
  const kind = espnHockeyKind(p), period = periodNumber(p.period?.number);
  const clockValue = String(p.clock?.displayValue ?? '').trim();
  const clock = /^\d+:[0-5]\d$/.test(clockValue) ? clockValue : null;
  const credited = p.team?.id != null ? String(p.team.id) : '';
  let untyped = 0;
  const players = (p.participants || []).filter(x => x.athlete).map(x => {
    const fill = ESPN_HOCKEY_UNTYPED[kind];
    const role = ESPN_HOCKEY_ROLE[x.type] || (Array.isArray(fill) ? fill[untyped++] : fill) || 'other';
    return { id:String(x.athlete.id ?? ''), name:x.athlete.displayName || x.athlete.fullName || '', short:x.athlete.shortName || x.athlete.displayName || '', role };
  });
  // ESPN credits a blocked shot to the blocking team. The model credits the shooter's team, like every other attempt,
  // from the shooter's own team when the box score has them: a teammate sometimes blocks the shot ("Nurse shot blocked
  // by Lund", both Sharks), and then both are one team.
  const teamOf = role => ctx.teamOf(players.find(x => x.role === role)?.id);
  const team = kind === 'block' ? teamOf('shooter') || (credited && ctx.other(credited)) : credited;
  const x = hockeyNum(p.coordinate?.x), y = hockeyNum(p.coordinate?.y);
  const strength = HOCKEY_STRENGTH[p.strength?.abbreviation] || null;
  const shootout = !ctx.postseason && period >= 5;
  const text = String(p.text || '');
  return {
    id:String(p.id ?? i), seq:Number(p.sequenceNumber) || i, kind, period, periodType:period == null ? null : shootout ? 'so' : period >= 4 ? 'ot' : 'reg',
    clock, t:hockeyElapsed(period, clock, shootout), team, blockedBy:kind === 'block' ? teamOf('blocker') || credited : '',
    players, x, y, located:x != null && y != null && Math.abs(x) <= 100 && Math.abs(y) <= 43,
    strength, emptyNet:strength === 'en' || /empty net/i.test(`${p.strength?.text || ''} ${text}`),
    shotType:['goal', 'shot', 'miss', 'block'].includes(kind) ? hockeyShotType(`${p.shotInfo?.text || ''} ${text}`) : null,
    penalty:kind === 'penalty' ? { min:Number(p.type.penaltyMinutes) || 0, kind:String(p.type.penaltyType || ''), name:String(p.type.text || '') } : null,
    scoring:!!p.scoringPlay && !shootout, score:{ away:hockeyNum(p.awayScore), home:hockeyNum(p.homeScore) }, shootout, text,
    label:String(p.type?.text || ''),
    review:kind === 'stoppage' ? espnHockeyReview(text) : null,
  };
}
const ESPN_SKATER_KEYS = { goals:'g', assists:'a', shotsTotal:'sog', plusMinus:'pm', timeOnIce:'toi', powerPlayTimeOnIce:'ppToi',
  shortHandedTimeOnIce:'shToi', evenStrengthTimeOnIce:'evToi', shifts:'shifts', hits:'hits', blockedShots:'blocks', faceoffsWon:'fow',
  faceoffsLost:'fol', penaltyMinutes:'pim', giveaways:'giveaways', takeaways:'takeaways' };
const ESPN_GOALIE_KEYS = { goalsAgainst:'ga', shotsAgainst:'sa', saves:'sv', savePct:'svPct', timeOnIce:'toi', powerPlaySaves:'ppSv',
  shortHandedSaves:'shSv', evenStrengthSaves:'evSv' };
const HOCKEY_TOI = new Set(['toi', 'ppToi', 'shToi', 'evToi']);
function espnHockeyLine(a, keys, map){
  const row = { id:String(a.athlete?.id), name:a.athlete?.displayName || '', short:a.athlete?.shortName || a.athlete?.displayName || '',
    pos:a.athlete?.position?.abbreviation || '', jersey:a.athlete?.jersey || '' };
  keys.forEach((k, i) => { const m = map[k]; if (m) row[m] = HOCKEY_TOI.has(m) ? String(a.stats?.[i] ?? '') : hockeyNum(a.stats?.[i]); });
  return row;
}
// fallback: the game's competitors ({ homeAway, team, score }) and status, for a summary without a header (a test's)
function hockeyFromEspn(s, fallback = {}){
  s = s || {};
  const comp = s.header?.competitions?.[0] || {};
  const postseason = Number(s.header?.season?.type) === 3;
  const box = s.boxscore || {};
  const sides = [comp.competitors, box.teams, fallback.sides].find(x => (x || []).some(c => c?.homeAway)) || [];
  const teams = ['away', 'home'].map(side => {
    const c = sides.find(x => x.homeAway === side) || {};
    const bt = (box.teams || []).find(x => String(x.team?.id) === String(c.team?.id)) || {};
    const stats = Object.fromEntries((bt.statistics || []).map(x => [x.name, hockeyNum(x.displayValue) ?? x.displayValue]));
    return { id:String(c.team?.id ?? ''), abbr:c.team?.abbreviation || '', name:c.team?.displayName || '', side, score:hockeyNum(scoreOf(c.score)), stats };
  }).filter(t => t.id);
  const ids = teams.map(t => t.id);
  const skaters = {}, goalies = {};
  for (const p of box.players || []) {
    const tid = String(p.team?.id);
    for (const grp of p.statistics || []) {
      const keys = grp.keys || [], goalie = /goalie/i.test(grp.name || '');
      const list = (grp.athletes || []).filter(a => a.athlete?.id != null).map(a => espnHockeyLine(a, keys, goalie ? ESPN_GOALIE_KEYS : ESPN_SKATER_KEYS));
      if (goalie) (goalies[tid] ||= []).push(...list);
      else (skaters[tid] ||= []).push(...list.map(r => ({ ...r, pts:(r.g || 0) + (r.a || 0) })));
    }
  }
  const rosterTeam = new Map([skaters, goalies].flatMap(by => Object.entries(by).flatMap(([tid, list]) => list.map(x => [x.id, tid]))));
  const ctx = { postseason, other:id => ids.find(x => x !== id) || '', teamOf:id => rosterTeam.get(id) || '' };
  const onIce = Object.fromEntries((s.onIce || []).map(o => [String(o.teamId), (o.entries || []).map(e => String(e.athleteid))]));
  const fa = comp.status?.featuredAthletes || fallback.status?.featuredAthletes || [];
  const person = f => f?.athlete?.id != null ? { id:String(f.athlete.id), name:f.athlete.displayName || f.athlete.fullName || '' } : null;
  const stars = ['firstStar', 'secondStar', 'thirdStar'].map((k, i) => { const f = fa.find(x => x.name === k), who = person(f);
    return who && { n:i + 1, ...who, team:String(f.team?.id ?? f.athlete?.team?.id ?? '') }; }).filter(Boolean);
  const plays = (s.plays || []).map((p, i) => espnHockeyPlay(p, i, ctx));
  // ESPN's running score counts shootout goals during the shootout: shootout plays keep the game score instead
  let last = { away:null, home:null };
  for (const p of plays) { if (p.shootout) p.score = { ...last }; else last = p.score; }
  return {
    source:'espn', postseason, period:periodNumber((comp.status || fallback.status)?.period) || Math.max(0, ...sides.map(c => c?.linescores?.length || 0)) || null,
    teams, plays, skaters, goalies, onIce, stars,
    decision:{ win:person(fa.find(x => x.name === 'winningGoalie')), loss:person(fa.find(x => x.name === 'losingGoalie')) },
  };
}

// The model for a game page's game, built once per summary (a refresh brings a new summary, so a new model) and again
// if the summary's plays, box score or on-ice list are replaced or grow in place. g.hockeyPlays: plays from another
// source, already in the model's shape (the PWHL's Game Center), used in place of the summary's; g.hockeyNames: its stars and
// goalies of record.
const hockeyModels = new WeakMap();
function hockeyGame(g){
  if (!g?.s || !isHockey(g.league)) return null;
  const s = g.s, key = [s.plays, s.plays?.length, s.boxscore, s.onIce, s.header, g.hockeyPlays, g.hockeyNames];
  const hit = hockeyModels.get(s);
  if (hit && hit.key.every((v, i) => v === key[i])) return hit.m;
  const m = hockeyFromEspn(s, { status:g.comp?.status,
    sides:[g.away && { homeAway:'away', ...g.away }, g.home && { homeAway:'home', ...g.home }].filter(Boolean) });
  if (g.hockeyPlays) m.plays = g.hockeyPlays;
  if (g.hockeyNames) Object.assign(m, { stars:g.hockeyNames.stars, decision:g.hockeyNames.decision });
  m.shootoutRounds = leagueOf(g.league).shootoutRounds || 3;
  hockeyModels.set(s, { key, m });
  return m;
}

/* ---------- Labels from the model ---------- */
// Periods 1–3, then OT; in the regular season period 5 is the shootout, in the playoffs it's 2OT and so on
const hockeyPerName = (m, n) => n <= 3 ? ordinal(n) : n === 4 ? 'OT' : m?.postseason ? `${n - 3}OT` : 'SO';
// The goalie in net for a team at play i, or null when the plays can't say. The only one who played; otherwise the one
// ESPN names on the attempts against the team around play i (a goal doesn't name him). The same goalie on both sides
// of it was in net; with a change in between, or none named before it, it can't be told (a starter who allows a goal
// before his first save and is pulled looks just like a reliever who allowed it). None named after it: whoever was
// named last finished the game.
function hockeyGoalieAt(m, tid, i){
  const list = m?.goalies[tid] || [], played = list.filter(x => mins(x.toi) > 0);
  if (played.length === 1) return played[0];
  const ids = new Set(list.map(x => x.id)), plays = m?.plays || [];
  const named = p => p && p.team !== tid ? p.players.find(x => x.role === 'goalie' && ids.has(x.id))?.id : null;
  let before = null, after = null;
  for (let j = Math.min(i, plays.length - 1); j >= 0 && !before; j--) before = named(plays[j]);
  for (let j = i + 1; j < plays.length && !after; j++) after = named(plays[j]);
  return before && (!after || after === before) ? list.find(x => x.id === before) || null : null;
}
/* The goalies of record for a final: { win:{ id, name, team }, loss:{ id, name, team }, ot:bool } (ot: a regular-season
   game decided in overtime or a shootout, so the loss is an OTL; a playoff overtime loss is an L), or null before the final. ESPN's once it names them; until then the NHL's rule:
   the goalies in net when the winning team scored the goal that put it ahead for good (its goal number the loser's final
   score plus one), whoever started. A shootout's deciding goal isn't a game goal (the winner's score counts it as one
   more): the goalies who finished. Only when the plays' goals add up to the final score; otherwise a team's only goalie,
   or unknown (null). */
function hockeyDecision(m, final){
  const [a, b] = m?.teams || [];
  if (!final || !a || !b || a.score == null || b.score == null || a.score === b.score) return null;
  const W = a.score > b.score ? a : b, L = W === a ? b : a, plays = m.plays;
  const ot = !m.postseason && (m.period > 3 || plays.some(p => p.shootout || p.periodType === 'ot' || p.periodType === 'so'));
  const goals = id => plays.filter(p => !p.shootout && p.kind === 'goal' && p.team === id).length;
  const shootout = plays.some(p => p.shootout);
  const complete = goals(L.id) === L.score && goals(W.id) === W.score - (shootout ? 1 : 0);
  let n = 0, at = -1; // -1: no play to go by (hockeyGoalieAt then gives a team's only goalie, or null)
  if (complete) at = shootout ? plays.length - 1 : plays.findIndex(p => !p.shootout && p.kind === 'goal' && p.team === W.id && ++n === L.score + 1);
  const of = (named, tid) => { const x = named || hockeyGoalieAt(m, tid, at); return x ? { id:x.id, name:x.name, team:tid } : null; };
  return { win:of(m.decision?.win, W.id), loss:of(m.decision?.loss, L.id), ot };
}
const hockeyClk = (m, p) => p.shootout ? 'SO' : [p.period == null ? '' : hockeyPerName(m, p.period), p.clock].filter(Boolean).join(' ');
// "2 min · tripping", "5 min major · fighting"
const hockeyPenLabel = pen => `${pen.min} min${pen.kind && !/^minor$/i.test(pen.kind) ? ' ' + pen.kind.toLowerCase() : ''} · ${String(pen.name || '').toLowerCase()}`;
const hockeyTeam = (m, id) => m?.teams.find(t => t.id === String(id)) || null;
const hockeyOther = (m, id) => m?.teams.find(t => t.id !== String(id)) || null;
const hockeyAttempt = p => !p.shootout && (p.kind === 'goal' || p.kind === 'shot' || p.kind === 'miss' || p.kind === 'block');
const hockeyOnGoal = p => !p.shootout && (p.kind === 'goal' || p.kind === 'shot');
// The team a play's team stat goes to: ESPN's credit, so a block counts for the blocking team
const hockeyStatTeam = p => p.kind === 'block' ? p.blockedBy : p.team;
// Goals in the game score so far (the shootout's don't count)
const hockeyGoals = m => (m?.plays || []).filter(p => p.scoring).length;
// A box score line by athlete id, skater or goalie
function hockeyLine(m, id){
  id = String(id);
  for (const t of m?.teams || []) {
    const sk = (m.skaters[t.id] || []).find(x => x.id === id);
    if (sk) return { ...sk, team:t.id, goalie:false };
    const gk = (m.goalies[t.id] || []).find(x => x.id === id);
    if (gk) return { ...gk, team:t.id, goalie:true };
  }
  return null;
}
// The Plays tab: every play, by period
function hockeyPlaysTab(g, live){
  const m = hockeyGame(g), all = (m?.plays || []).filter(hockeyShown);
  if (!all.length) return `<div class="empty">No plays yet.</div>`;
  const periods = all.map(p => p.period), { period } = gameUi(g);
  let list = period === 'all' ? all : all.filter(p => p.period === Number(period));
  if (live) list = [...list].reverse();
  return `<div class="box">${periodChips(g, periods, n => hockeyPerName(m, n))}<ul class="plays">${list.map(p => hockeyPlayRow(g, p)).join('')}</ul></div>`;
}
/* Challenges and reviews, with the goal each one was about:
   [{ play, challenger (team id, '' for a league or video review), league:bool, reason,
      goal: 'overturned'  a goal on the ice taken off (the challenge worked: it was the other team's goal)
            'stands'      a goal on the ice that stood (the challenge failed)
            'awarded'     a goal waved off on the ice that counts after all (the challenger's own)
            'waved-off'   a goal waved off on the ice that stayed off (the challenger's own; the challenge failed)
            null          a video review with no goal at that moment (a high stick)
      goalPlay (the goal that counts, or null), team (whose goal it was, '' when unknown) }]
   ESPN gives the call after the challenge ("goal" or "no goal"), not whether it worked: a failed coach's challenge
   costs a delay-of-game minor ("Delay Game - Unsucc chlg") at the same moment, which says which. An overturned goal
   isn't in the plays any more; one that counts is the goal at the same moment. */
function hockeyReviews(m){
  const plays = m?.plays || [], sideId = side => m.teams.find(t => t.side === side)?.id || '';
  const other = id => m.teams.find(t => t.id !== id)?.id || '';
  const same = (p, q) => q.period === p.period && q.clock != null && p.clock != null && Math.abs(q.t - p.t) < 0.05;
  return plays.filter(p => p.review).map(p => {
    const r = p.review, challenger = r.by === 'away' || r.by === 'home' ? sideId(r.by) : '';
    const failed = !!challenger && plays.some(q => q.penalty && same(p, q) && /unsucc/i.test(`${q.penalty.name} ${q.text}`));
    const near = r.call === 'no goal' ? null : plays.find(q => q.kind === 'goal' && !q.shootout && same(p, q)) || null;
    const goal = r.call === 'goal' ? (challenger && !failed ? 'awarded' : 'stands')
      : r.call === 'no goal' ? (failed ? 'waved-off' : 'overturned') : near ? 'stands' : null;
    const team = near?.team || (!challenger ? '' : goal === 'overturned' || goal === 'stands' ? other(challenger) : challenger);
    return { play:p, challenger, league:r.by === 'league', reason:r.reason, goal, goalPlay:near, team };
  });
}
const HOCKEY_REVIEW_REASON = { 'goal interference':'goaltender interference', 'off-side':'offside' };
// "SJ challenge for goaltender interference", "League review for offside", "Video review"
function hockeyReviewWho(m, r){
  const why = HOCKEY_REVIEW_REASON[r.reason] || r.reason, abbr = m.teams.find(t => t.id === r.challenger)?.abbr;
  return `${abbr ? `${abbr} challenge` : r.league ? 'League review' : 'Video review'}${why ? ` for ${why}` : ''}`;
}
const HOCKEY_REVIEW_RESULT = { overturned:'overturned', stands:'stands', awarded:'awarded', 'waved-off':'stays waved off' };
// What came of it, for the goal's line: "the goal stands", "goal awarded"
const hockeyReviewNote = (m, r) => `${hockeyReviewWho(m, r)}: ${r.goal === 'awarded' ? 'goal awarded' : 'the goal stands'}`;
// A review's play-by-play line: "VAN goal overturned: SJ challenge for goaltender interference"
function hockeyReviewText(m, r){
  if (!r.goal) return hockeyReviewWho(m, r);
  const abbr = m.teams.find(t => t.id === r.team)?.abbr;
  return `${abbr ? `${abbr} goal` : 'Goal'} ${HOCKEY_REVIEW_RESULT[r.goal]}: ${hockeyReviewWho(m, r)}`;
}
// No goal after a review: taken off, or waved off and kept off
const hockeyNoGoal = r => r.goal === 'overturned' || r.goal === 'waved-off';
// Hockey, from the model: every goal, the shootout's too (they carry no running score), and every goal taken off on a
// challenge or review, where it was scored
function hockeyScoringSummary(g){
  const m = hockeyGame(g), seen = new Set();
  const reviews = hockeyReviews(m), stood = new Map(reviews.filter(r => r.goalPlay).map(r => [r.goalPlay.id, r]));
  const goals = (m?.plays || []).filter(p => p.kind === 'goal' && !seen.has(p.id) && seen.add(p.id));
  const off = reviews.filter(hockeyNoGoal);
  const list = [...goals.map(p => ({ p })), ...off.map(r => ({ p:r.play, r }))].sort((a, b) => a.p.seq - b.p.seq);
  if (!list.length) return '';
  return scoringBox(g, list.map(({ p, r }) => {
    const clk = `<span class="clk">${esc(hockeyClk(m, p))}</span>`;
    if (r) return `<li class="scoring overturned">${clk}${img(r.team ? teamLogoById(g, r.team) : '', '', '')}<span class="txt"><span class="gstr nogoal">No goal</span>${esc(hockeyReviewText(m, r))}</span><span class="scr"></span></li>`;
    const s = stood.get(p.id);
    return `<li class="scoring">${clk}${img(teamLogoById(g, p.team || undefined), '', '')}<span class="txt">${hockeyGoalTag(p)}${esc(p.text)}${s ? `<span class="rvw">${esc(hockeyReviewNote(m, s))}</span>` : ''}</span><span class="scr">${hockeyPlayScore(p)}</span></li>`;
  }).join(''));
}
// NHL intermissions and timeouts, from the status and ESPN's plays: what trackGameBreak needs, or null
function hockeyBreak(g, L){
  const period = g.comp.status?.period || 0;
  const plays = g.s.plays || [];
  let last = plays[plays.length - 1];
  let kind = null, secs = 0;
  if (endOfPeriod(g)) {
    if (g.league === 'nhl') {
      const ot = period >= 3, playoffs = g.s.header?.season?.type === 3;
      const away = num(scoreOf(g.away?.score)), home = num(scoreOf(g.home?.score));
      // A tied game can continue after regulation or overtime. The shootout ends a regular-season game.
      if (ot && (away == null || away !== home || !playoffs && period >= 5)) return null;
      [kind, secs] = ['Intermission', !ot ? L.period : playoffs ? L.playoffOt : L.ot];
    } else if (L.period) [kind, secs] = ['Break', L.period];
  } else if (L.timeout && last) {
    if (!last.period?.number || !period || last.period.number === period) {
      secs = hockeyTimeoutLength(g, plays, last, L.timeout);
      const caller = secs ? hockeyTimeoutCaller(g, last)?.team?.abbreviation : '';
      if (secs) kind = caller ? `${caller} timeout` : 'Timeout';
      else if (nhlLikelyTvTimeout(g, last)) [kind, secs] = ['TV timeout', L.timeout];
    }
  }
  if (!kind) return null;
  return {
    kind, secs, period, playId:last?.id, wallclockMs:last?.wallclock ? Date.parse(last.wallclock) : null,
    periodEnd:PERIOD_END_PLAY.test(last?.type?.text || '') &&
      (!last?.period?.number || !period || Number(last.period.number) === Number(period)),
  };
}

/* The shootout, round by round, from the model's shootout plays (regular season only; playoff ties play on).
   HockeyShootout = {
     rounds:[{ n, [teamId]:Attempt }],   each team's nth attempt is round n: teams alternate, whoever shot first
     goals:{ [teamId]:n }, first:teamId,  the team that shot first
     next:teamId|null,                   who shoots next (null once it's over)
     round,                              the round being shot (the last one once it's over); taken:{ [teamId]:n }
     over:bool, winner:teamId|null,      over: the feed ended it, or one team can't catch up in the first 3 rounds
   }
   Attempt = { id, team, shooter, shooterId, goalie, goalieId, goal:bool, result:'Goal'|'Saved'|'Missed'|'Blocked' }
   goalies:{ [teamId]:{ id, name, faced, stopped } }  each team's goalie tonight, from the other team's attempts */
const HOCKEY_SO_RESULT = { goal:'Goal', shot:'Saved', miss:'Missed', block:'Blocked' };
function hockeyShootout(m){
  const plays = (m?.plays || []).filter(p => p.shootout);
  const shots = plays.filter(p => HOCKEY_SO_RESULT[p.kind] && p.team);
  if (!shots.length) return null;
  const rounds = [], goals = {}, taken = {};
  for (const p of shots) {
    const n = taken[p.team] = (taken[p.team] || 0) + 1;
    const who = role => p.players.find(x => x.role === role);
    const shooter = who(p.kind === 'goal' ? 'scorer' : 'shooter') || who('shooter') || who('scorer');
    const goalie = who('goalie');
    (rounds[n - 1] ||= { n })[p.team] = { id:p.id, team:p.team, shooter:shooter?.name || '', shooterId:shooter?.id || '', goalie:goalie?.name || '',
      goalieId:goalie?.id || '', goal:p.kind === 'goal', result:p.result || HOCKEY_SO_RESULT[p.kind] };
    goals[p.team] = (goals[p.team] || 0) + (p.kind === 'goal' ? 1 : 0);
  }
  const first = shots[0].team, teams = [...new Set([...(m.teams || []).map(t => String(t.id)), ...shots.map(p => p.team)])];
  const second = teams.find(t => t !== first) || null;
  for (const t of [first, second]) if (t) { goals[t] ||= 0; taken[t] ||= 0; }
  const g1 = goals[first], g2 = second ? goals[second] : 0, t1 = taken[first], t2 = second ? taken[second] : 0;
  // In the first 3 rounds a team is out when its goals plus its shots left can't reach the other's. In sudden death
  // (once either team has started a fourth round), only a finished round with one team ahead decides it.
  const regular = m.shootoutRounds || 3, left = t => Math.max(0, regular - t);
  const clinched = t1 <= regular && t2 <= regular ? g1 + left(t1) < g2 || g2 + left(t2) < g1 : t1 === t2 && g1 !== g2;
  const over = plays.some(p => p.kind === 'shootout-end' || p.kind === 'game-end') || clinched;
  const winner = over && g1 !== g2 ? (g1 > g2 ? first : second) : null;
  const next = over ? null : t2 < t1 ? second : first;
  // Each team's goalie: the one named on the other team's attempts (the last named, if they changed)
  const goalies = {};
  for (const t of [first, second].filter(Boolean)) {
    const against = rounds.map(r => r[t === first ? second : first]).filter(Boolean), named = against.filter(a => a.goalieId).at(-1);
    goalies[t] = { id:named?.goalieId || '', name:named?.goalie || '', faced:against.length, stopped:against.filter(a => !a.goal).length };
  }
  return { regular, rounds, goals, taken, first, next, over, winner, round:next ? taken[next] + 1 : rounds.length, goalies };
}
// "Round 4 (sudden death) · tied 1–1 · SJ shooting", or "SJ wins 2–1 in 5 rounds"
function hockeyShootoutStatus(so, sides){
  const abbr = id => sides.find(s => s.id === id)?.team.abbreviation || '';
  const [a, b] = sides.map(s => so.goals[s.id] || 0);
  const score = `${Math.max(a, b)}–${Math.min(a, b)}`, rounds = n => `${n} round${n === 1 ? '' : 's'}`;
  const lead = a === b ? `tied ${a}–${b}` : `${abbr(a > b ? sides[0].id : sides[1].id)} leads ${score}`;
  // Sudden death once 3 rounds are done: a round decides it
  const status = so.over ? (so.winner ? `${abbr(so.winner)} wins ${score} in ${rounds(so.rounds.length)}` : `over after ${rounds(so.rounds.length)}`)
    : `Round ${so.round}${so.round > so.regular ? ' (sudden death)' : ''} · ${lead} · ${abbr(so.next)} shooting`;
  return status;
}
const hockeySoSides = g => [g.away, g.home].filter(c => c?.team?.id != null).map(c => ({ id:String(c.team.id), team:c.team }));
// The shootout box: a row per team (away first, like the line score), a column per round, the total
function hockeyShootoutBox(g){
  const so = hockeyShootout(hockeyGame(g));
  if (!so) return '';
  const sides = hockeySoSides(g);
  const cols = Math.max(3, so.round);
  const mark = a => !a ? '' : a.goal ? '<span class="so-mark so-goal" aria-label="Goal">✓</span>' : `<span class="so-mark so-miss" aria-label="${esc(a.result)}">✕</span>`;
  const cell = (side, i) => {
    const a = so.rounds[i]?.[side.id], up = so.next === side.id && i === so.taken[side.id];
    return `<td class="${[up ? 'so-up' : '', i + 1 === so.round && !so.over ? 'so-now' : ''].filter(Boolean).join(' ')}"${a ? ` title="${esc(`${a.shooter}: ${a.result.toLowerCase()}${a.goalie && a.result === 'Saved' ? ` by ${a.goalie}` : ''}`)}"` : ''}>${mark(a)}</td>`;
  };
  const status = hockeyShootoutStatus(so, sides);
  const head = `<tr><th></th>${Array.from({ length:cols }, (_, i) => `<th class="${i + 1 === so.round && !so.over ? 'so-now' : ''}">${i + 1}</th>`).join('')}<th>T</th></tr>`;
  const rows = sides.map(s => `<tr class="${so.winner === s.id ? 'so-win' : ''}"><th scope="row"><span class="so-team">${img(logoOf(s.team), 'logo')}${esc(s.team.abbreviation || '')}</span></th>${Array.from({ length:cols }, (_, i) => cell(s, i)).join('')}<td class="so-t">${so.goals[s.id] || 0}</td></tr>`).join('');
  const [now, ...rest] = status.split(' · ');
  const sub = so.over ? esc(status) : `<b>${esc(now)}</b>${rest.map(x => ` · ${esc(x)}`).join('')}`;
  return `<div class="box so-box"><h3>Shootout <span class="sub">${sub}</span></h3>
    <table class="so-grid" aria-label="Shootout by round"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
}

/* The shootout summary, after the scoring summary: each team's goalie (tonight and his season in shootouts), then every
   shooter in order, whether he scored, and his season in shootouts. Season numbers come from the teams' player stats
   (NHL, loaded with the game's extras); without them, just tonight. */
function hockeyShootoutSeason(g, teamId, id){
  if (!id) return null;
  const p = Object.values(g.nx?.players?.[teamId] || {}).flat().find(x => String(x.id) === String(id));
  const v = k => Number(p?.vals?.[k]?.value);
  return p ? { attempts:v('shootoutAttempts'), goals:v('shootoutGoals'), faced:v('shootoutShotsAgainst'), saves:v('shootoutSaves'),
    svPct:p.vals.shootoutSavePct?.displayValue || '' } : null;
}
function hockeyShootoutSummary(g){
  const so = hockeyShootout(hockeyGame(g));
  if (!so) return '';
  const sides = hockeySoSides(g), logo = id => img(logoOf(sides.find(s => s.id === id)?.team), '', '');
  const n = (x, one, many) => `${x} ${x === 1 ? one : many}`;
  const goalies = sides.map(s => {
    const k = so.goalies[s.id];
    if (!k?.faced) return '';
    const season = hockeyShootoutSeason(g, s.id, k.id);
    const seasonText = season && Number.isFinite(season.faced) && season.faced > 0 ? `season: ${season.saves} of ${season.faced} (${season.svPct || (season.saves / season.faced).toFixed(3).replace(/^0/, '')})`
      : season && season.faced === 0 ? 'first shootout of the season' : '';
    return `<li><span class="clk">G</span>${logo(s.id)}<span class="txt">${esc(k.name || `${s.team.abbreviation} goalie`)} <span class="small">· stopped ${k.stopped} of ${k.faced}${seasonText ? ` · ${esc(seasonText)}` : ''}</span></span><span class="scr"></span></li>`;
  }).join('');
  const order = [so.first, ...sides.map(s => s.id).filter(id => id !== so.first)];
  const shots = so.rounds.flatMap(r => order.map(id => r[id]).filter(Boolean).map(a => ({ ...a, n:r.n })));
  const shooters = shots.map(a => {
    const season = hockeyShootoutSeason(g, a.team, a.shooterId);
    const seasonText = season && Number.isFinite(season.attempts) ? (season.attempts ? `season: ${season.goals} for ${season.attempts}` : 'first attempt this season') : '';
    const result = a.goal ? '' : ` · ${a.result.toLowerCase()}${a.goalie && a.result === 'Saved' ? ` by ${a.goalie}` : ''}`;
    return `<li class="${a.goal ? 'scoring' : ''}"><span class="clk">R${a.n}</span>${logo(a.team)}<span class="txt">${playerLink(g.league, a.shooterId, esc(a.shooter))}<span class="small">${esc(result)}${seasonText ? ` · ${esc(seasonText)}` : ''}</span></span><span class="scr">${a.goal ? '<span class="so-mark so-goal" aria-label="Goal">✓</span>' : '<span class="so-mark so-miss" aria-label="No goal">✕</span>'}</span></li>`;
  }).join('');
  const per = sides.map(s => `${s.team.abbreviation} ${so.goals[s.id] || 0} for ${so.taken[s.id] || 0}`).join(' · ');
  return `<div class="box so-sum"><h3>Shootout summary <span class="sub">${esc(so.over ? hockeyShootoutStatus(so, sides) : per)}</span></h3>
    ${goalies ? `<h4 class="so-h">Goalies</h4><ul class="plays">${goalies}</ul>` : ''}
    <h4 class="so-h">Shooters <span class="small">${esc(so.over ? per : '')}</span></h4><ul class="plays so-list">${shooters}</ul></div>`;
}

// Who called a hockey timeout: the NHL logs "Timeout - Home"; otherwise the team on the play.
// Official, TV and media timeouts have no caller.
function hockeyTimeoutCaller(g, play){
  const type = play?.type?.text || '', text = play?.text || '';
  if (/official|\btv\b|media/i.test(`${type} ${text}`)) return null;
  if (g.league === 'nhl') {
    const side = text.match(/^timeout\s*-\s*(home|away|visitor)$/i)?.[1]?.toLowerCase();
    return side ? (side === 'home' ? g.home : g.away) : null;
  }
  return play?.team?.id != null ? [g.away, g.home].find(c => String(c?.team?.id) === String(play.team.id)) || null : null;
}
function hockeyTimeoutLength(g, plays, play, fallback){
  const type = play?.type?.text || '', description = play?.text || '';
  const nhlTeam = g.league === 'nhl' && (/^timeout\s*-\s*(home|away|visitor)$/i.test(description) || /^team timeout$/i.test(type));
  if (nhlTeam) return 30;
  // Hockey TV timeouts are typed as Stoppage. Elsewhere use the play type so a review that mentions a timeout doesn't start a clock.
  if (/^end of\b/i.test(type) || (!/\btimeout\b/i.test(type) && !(g.league === 'nhl' && /^tv timeout$/i.test(description)))) return 0;
  if (/\b30[\s-]*(?:seconds?|secs?)\b/i.test(type) || /\b30[\s-]*(?:seconds?|secs?)\s+timeout\b/i.test(description)) return 30;
  return fallback;
}
