/* ---------- Gamecast ---------- */
function renderGamecast(g){
  const parts = [];
  if (fam(g.league) === 'nfl') parts.push(nflField(g), fbInsights(g));
  if (g.league === 'mlb') parts.push(mlbDiamond(g), baseInsights(g));
  if (fam(g.league) === 'nba') parts.push(nbaLive(g), ballInsights(g));
  if (isSoccer(g.league)) parts.push(soccerInsights(g));
  if (pxFamily(g.league)) parts.push(pxStreaks(g));
  if (g.league === 'nhl') parts.push(nhlLive(g), nhlPenaltyBox(g), nhlChancesBox(g), nhlInsights(g), nhlStreaks(g), nhlOnIce(g), nhlShots(g), nhlMilestones(g));
  // the latest plays come right after the live situation; charts follow
  parts.push(recentPlays(g), fam(g.league) === 'nba' ? nbaShots(g) : '', winProb(g), quickCompare(g), scoringSummary(g), g.league === 'nhl' ? nhlPenaltySummary(g) : '', leaders(g));
  return parts.filter(Boolean).join('') || (g.league === 'pwhl' ? '<div class="empty">Live game details are unavailable.</div>' : '');
}
function lastPlays(g, n){
  if (fam(g.league) === 'nfl') {
    const d = g.s.drives || {};
    return fbDriveList(g).flatMap(fbPlays).slice(-n).reverse();
  }
  if (isHockey(g.league)) return (hockeyGame(g)?.plays || []).filter(p => !NHL_SKIP.test(p.label) && p.text).slice(-n).reverse();
  const ps = (g.s.plays || []).filter(p => g.league !== 'mlb' || (p.summaryType !== 'P' && p.text && !/batterpitcher|inning/.test(p.type?.type || '')));
  return ps.slice(-n).reverse();
}
function recentPlays(g){
  const ps = lastPlays(g, 8);
  if (!ps.length) return '';
  const clk = p => g.league === 'mlb' ? `${p.period?.type === 'Bottom' ? 'B' : 'T'}${p.period?.number}` : fam(g.league) === 'nba' ? `${nbaPer(p.period?.number)} ${p.clock?.displayValue || ''}`
    : isSoccer(g.league) ? soccerClk(p) : `Q${p.period?.number} ${p.clock?.displayValue || ''}`;
  return `<div class="box"><h3>Latest plays <span class="sub">new plays appear automatically</span></h3><ul class="plays">${ps.map(p => isHockey(g.league) ? hockeyPlayRow(g, p) : playRow(g, p, clk(p))).join('')}</ul></div>`;
}
function quickCompare(g){
  const [a, h] = orderedTeams(g);
  if (!a || !h) return '';
  const want = { nba:['fieldGoalPct', 'threePointFieldGoalPct', 'totalRebounds', 'assists', 'totalTurnovers', 'pointsInPaint', 'fastBreakPoints'],
                 nfl:['totalYards', 'netPassingYards', 'rushingYards', 'thirdDownEff', 'turnovers', 'possessionTime', 'totalPenaltiesYards'],
                 hockey:['shotsTotal', 'powerPlayGoals', 'powerPlayOpportunities', 'faceoffPercent', 'hits', 'blockedShots', 'takeaways', 'giveaways', 'penaltyMinutes'] }[isHockey(g.league) ? 'hockey' : fam(g.league)];
  if (!want) return '';
  const rows = want.map(n => {
    const sa = (a.statistics || []).find(s => s.name === n), sh = (h.statistics || []).find(s => s.name === n);
    return sa ? cmpRow(sa.label, sa.displayValue, sh?.displayValue ?? '', { lowerBetter:/turnover|penalt|giveaway/i.test(n), noBar:n === 'possessionTime' }) : '';
  }).join('');
  return rows ? `<div class="box"><h3>Key stats</h3>${cmpHead(g)}<div class="cmp" style="--ac:${g.ac};--hc:${g.hc}">${rows}</div></div>` : '';
}

/* NFL field */
/* ---------- Football: possession, drives and scores ---------- */
// Who has the ball on a play: the team at its start (ESPN), else the drive's team.
const fbPossId = (p, dr) => String(p.start?.team?.id || dr?.team?.id || '');
// Position on the field drawn left (away goal line, 0) to right (home goal line, 100), for a team yte yards from the end zone it attacks
const fbAbs = (g, teamId, yte) => yte == null || yte === '' || !teamId ? null : String(teamId) === String(g.away?.team?.id) ? 100 - Number(yte) : Number(yte);
const fbColor = (g, id) => String(id) === String(g.away?.team?.id) ? g.ac : g.hc;
function fbDriveList(g){
  const d = g.s.drives || {};
  const list = [...(d.previous || [])];
  if (d.current && !list.some(x => x.id === d.current.id)) list.push(d.current);
  return list;
}
// Each play with possTeam (who had the ball) and team (who it counts for: the scorer on a scoring play, which can be the defense)
function fbPlays(dr){
  return (dr.plays || []).map(p => {
    const poss = fbPossId(p, dr);
    return { ...p, possTeam:poss, team:{ id:p.scoringPlay ? String(p.end?.team?.id || poss) : poss } };
  });
}
// Play text without the clock and formation prefixes: "(12:40) No Huddle-Shotgun #4 D.Green rush…" → "#4 D.Green rush…"
const fbCleanText = t => String(t || '').replace(/^\(\d{1,2}:\d{2}\)\s*/, '').replace(/^\((?:Shotgun|No Huddle(?:, Shotgun)?|No Huddle-Shotgun)\)\s*/i, '').replace(/^(?:No Huddle-)?Shotgun\s+|^No Huddle\s+/i, '').trim();
// The scoring play for the banner: up to "TOUCHDOWN" or "GOOD" (not the extra point after it), without jersey numbers
const fbScoreText = t => { const c = fbCleanText(t).replace(/#\d+\s+/g, ''); const m = c.match(/^.*?\b(?:TOUCHDOWN|GOOD)\b/i); return (m ? m[0] : c).replace(/,?\s*clock\s+\d+:\d+.*$/i, '').replace(/[,.]\s*$/, ''); };
// A player name in ESPN play text: "D.Green", "#4 D.Green", "A.St. Brown", "J.Smith-Njigba"
const FB_NAME = "(?:#\\d+\\s+)?([A-Z][a-z]?\\.\\s?[A-Z][A-Za-z'\\-]+(?:\\.?\\s[A-Z][A-Za-z'\\-]+)?)";
const fbFirstName = t => (t.match(new RegExp(FB_NAME)) || [])[1];
// The drive's main contributors from its play text: passing (completions/attempts, yards, TDs), rushing and receiving
function fbDriveStars(dr){
  const pass = {}, rush = {}, rec = {};
  const fumble = /\bfumble[ds]?\b/i;
  const add = (m, name, k, v = 1) => { if (!name) return; (m[name] ||= { name, n:0, att:0, yds:0, td:0 }); m[name][k] += v; };
  for (const p of dr?.plays || []) {
    const type = p.type?.text || '', text = fbCleanText(p.text);
    if (p.isPenalty || /no play|penalty/i.test(type) || /\bNO PLAY\b/.test(text)) continue;
    const yds = Number(p.statYardage) || 0, td = /touchdown/i.test(type) ? 1 : 0;
    if (/pass/i.test(type) || /\bpass\b/.test(text)) {
      if (/sack/i.test(type)) continue;
      const qb = (text.match(new RegExp(FB_NAME + '\\s+pass\\b')) || [])[1];
      add(pass, qb, 'att');
      const catchText = text.split(fumble, 1)[0];
      const gain = catchText.match(/\bfor (?:(-?\d+) yards?|no gain)\b/i);
      if (/reception|passing touchdown/i.test(type) ||
          (/\bpass complete\b/i.test(catchText) || gain && /\bpass (?:short|deep)\b/i.test(catchText)) && !/incomplete/i.test(catchText)) {
        const to = (catchText.match(new RegExp('\\bpass\\b.*?\\bto\\s+' + FB_NAME)) || [])[1];
        // A fumble's statYardage can describe the recovery. Use the gain stated before the fumble.
        const passYds = fumble.test(type) || catchText !== text ? Number(gain?.[1] ?? 0) : yds;
        add(pass, qb, 'n'); add(pass, qb, 'yds', passYds); add(pass, qb, 'td', td);
        add(rec, to, 'n'); add(rec, to, 'yds', passYds); add(rec, to, 'td', td);
      }
    } else if (/rush/i.test(type)) {
      const rb = fbFirstName(text);
      add(rush, rb, 'n'); add(rush, rb, 'yds', yds); add(rush, rb, 'td', td);
    }
  }
  const tdTxt = r => r.td ? `, ${r.td} TD` : '';
  const lines = [
    ...Object.values(pass).filter(r => r.att).map(r => ({ yds:r.yds + 1000, text:`${r.name} ${r.n}/${r.att}, ${r.yds} yds${tdTxt(r)}` })), // the passer first
    ...Object.values(rush).filter(r => r.n).map(r => ({ yds:r.yds, text:`${r.name} ${r.n} ${r.n === 1 ? 'rush' : 'rushes'}, ${r.yds} yds${tdTxt(r)}` })),
    ...Object.values(rec).filter(r => r.n).map(r => ({ yds:r.yds, text:`${r.name} ${r.n} ${r.n === 1 ? 'catch' : 'catches'}, ${r.yds} yds${tdTxt(r)}` })),
  ].sort((a, b) => b.yds - a.yds);
  return lines.slice(0, 3).map(l => l.text);
}
/* ---------- Football insights ---------- */
// Up to three things that stand out in this game: players against their earlier games this season (ESPN game logs,
// which don't include this game), plus the turnover battle and third downs from the team box score.
const FB_INS = [ // [box category, box stat = game log stat, one, many, kind]
  ['passing', 'interceptions', 'interception', 'interceptions', 'count'],
  ['passing', 'passingTouchdowns', 'touchdown pass', 'touchdown passes', 'count'],
  ['rushing', 'rushingTouchdowns', 'rushing touchdown', 'rushing touchdowns', 'count'],
  ['receiving', 'receivingTouchdowns', 'receiving touchdown', 'receiving touchdowns', 'count'],
  ['defensive', 'sacks', 'sack', 'sacks', 'count'],
  ['interceptions', 'interceptions', 'interception', 'interceptions', 'count'],
  ['passing', 'passingYards', 'passing yard', 'passing yards', 'yards', 250],
  ['rushing', 'rushingYards', 'rushing yard', 'rushing yards', 'yards', 90],
  ['receiving', 'receivingYards', 'receiving yard', 'receiving yards', 'yards', 90],
];
// Box score rows for the insight stats: { id, name, team, teamId, cat, key, value }
function fbInsightRows(g){
  const rows = [];
  for (const p of g.s.boxscore?.players || []) for (const gp of p.statistics || []) {
    const k = gp.keys || [];
    for (const [cat, key] of FB_INS) {
      if (gp.name !== cat || k.indexOf(key) < 0) continue;
      for (const a of gp.athletes || []) {
        const v = Number(a.stats?.[k.indexOf(key)]);
        if (a.athlete?.id && v > 0) rows.push({ id:String(a.athlete.id), name:a.athlete.displayName || a.athlete.shortName,
          team:p.team?.abbreviation, teamId:p.team?.id, cat, key, value:v });
      }
    }
  }
  return rows;
}
// Who needs a game log: anyone with a count stat, and the top two in each yardage category per team
function fbInsightPlayers(g){
  const rows = fbInsightRows(g), ids = new Set();
  for (const r of rows) {
    const rule = FB_INS.find(x => x[0] === r.cat && x[1] === r.key);
    if (rule[4] === 'count') ids.add(r.id);
    else if (rows.filter(o => o.cat === r.cat && o.key === r.key && o.team === r.team && o.value > r.value).length < 2) ids.add(r.id);
  }
  return [...ids];
}
