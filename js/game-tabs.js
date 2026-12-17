/* ---------- Box score ---------- */
// My team (one on this view's home screen) first, whether home or away; otherwise the away team first.
// One of this region's teams, whatever the setting
const isLocal = (league, id) => TEAMS.some(t => t.league === league && String(t.id) === String(id));
// Every bias (my team first, goal lights, celebrations) goes through here, so the Local bias setting turns them all off
const isMine = (league, id) => localBias && fanView().teams.some(t => t.league === league && String(t.id) === String(id));
function orderedPlayers(g){
  const ps = g.s.boxscore?.players || [];
  const rank = p => isMine(g.league, p.team?.id) ? 0 : String(p.team?.id) === String(g.away?.team?.id) ? 1 : 2;
  return [...ps].sort((a, b) => rank(a) - rank(b));
}
function grpTitle(gp){
  const t = gp.name || gp.type || gp.text || '';
  return t ? t.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()) : '';
}
function nbaDerived(gp){
  const L = gp.labels || [];
  const iP = L.indexOf('PTS'), iFG = L.indexOf('FG'), i3 = L.indexOf('3PT'), iFT = L.indexOf('FT');
  if (iP < 0 || iFG < 0 || iFT < 0) return null;
  return {
    labels:['TS%', 'eFG%'],
    calc(stats){
      const [fgm, fga] = String(stats[iFG] || '').split('-').map(Number);
      const [, fta] = String(stats[iFT] || '').split('-').map(Number);
      const [tpm] = String(stats[i3] || '').split('-').map(Number);
      const pts = Number(stats[iP]);
      if (!fga && !fta) return ['–', '–'];
      const ts = pts / (2 * (fga + 0.44 * fta));
      const efg = fga ? (fgm + 0.5 * (tpm || 0)) / fga : null;
      return [pct(ts), efg == null ? '–' : pct(efg)];
    }
  };
}
// NHL box score: ESPN sends ~20 columns per skater; show the usual hockey line. Keys are ESPN's stat keys.
const NHL_BOX = {
  skater:[['goals','G'], ['assists','A'], ['=pts','PTS'], ['plusMinus','+/-'], ['shotsTotal','S'], ['hits','HIT'], ['blockedShots','BLK'], ['penaltyMinutes','PIM'], ['faceoffPercent','FO%'], ['timeOnIce','TOI']],
  goalies:[['goalsAgainst','GA'], ['shotsAgainst','SA'], ['saves','SV'], ['savePct','SV%'], ['timeOnIce','TOI'], ['penaltyMinutes','PIM']],
};
const NHL_GROUP = { forwards:'Forwards', defenses:'Defense', goalies:'Goalies', skaters:'Skaters' };
// Forwards and defense in one Skaters table, by points, then ice time
function nhlMergeSkaters(groups){
  const fw = groups.find(x => x.name === 'forwards'), df = groups.find(x => x.name === 'defenses'), base = fw || df;
  if (!base) return groups;
  const k = base.keys || [], ig = k.indexOf('goals'), ia = k.indexOf('assists'), it = k.indexOf('timeOnIce');
  const n = (a, i) => Number(a.stats?.[i]) || 0, pts = a => n(a, ig) + n(a, ia), toi = a => mins(a.stats?.[it]) || 0;
  const athletes = [...(fw?.athletes || []), ...(df?.athletes || [])].sort((a, b) => pts(b) - pts(a) || toi(b) - toi(a));
  return [{ ...base, name:'skaters', athletes }, ...groups.filter(x => !['forwards', 'defenses', 'skaters'].includes(x.name))];
}
function nhlBox(gp){
  const keys = gp.keys || [], L = gp.labels || [];
  const spec = NHL_BOX[gp.name === 'goalies' ? 'goalies' : 'skater'];
  const cols = spec.map(([k, label]) => {
    if (k === '=pts') { const ig = keys.indexOf('goals'), ia = keys.indexOf('assists'); return ig < 0 || ia < 0 ? null : { label, get:st => String(Number(st[ig]) + Number(st[ia])) }; }
    const i = keys.indexOf(k);
    if (k === 'faceoffPercent') { // a dash for players who took no faceoffs (most defensemen)
      const iw = keys.indexOf('faceoffsWon'), il = keys.indexOf('faceoffsLost');
      return i < 0 ? null : { label, get:st => iw >= 0 && il >= 0 && !(Number(st[iw]) + Number(st[il])) ? '–' : st[i] };
    }
    return i < 0 ? null : { label, get:st => st[i] };
  }).filter(Boolean);
  const useCols = cols;
  if (!useCols.length) return null;
  return { labels:useCols.map(c => c.label), pick:st => useCols.map(c => c.get(st) ?? ''), descs:useCols.map(c => (gp.descriptions || [])[L.indexOf(c.label)] || '') };
}
function renderBox(g){
  if (isSoccer(g.league)) return soccerBox(g);
  const players = g.league === 'pwhl'
    ? orderedPlayers(g).filter(team => team.statistics?.some(group => group.athletes?.length))
    : orderedPlayers(g);
  if (!players.length) return `<div class="empty">Box score isn't available yet.</div>`;
  const teams = players.map(p => {
    const groups = (g.league === 'nhl' ? nhlMergeSkaters(p.statistics || []) : p.statistics || []).filter(gp => (gp.athletes || []).length).map(gp => {
      const der = fam(g.league) === 'nba' ? nbaDerived(gp) : null;
      const nhl = g.league === 'nhl' ? nhlBox(gp) : null;
      const labels = nhl ? nhl.labels : [...(gp.labels || []), ...(der ? der.labels : [])];
      const desc = nhl ? nhl.descs : gp.descriptions || [];
      const title = (g.league === 'nhl' && NHL_GROUP[gp.name]) || grpTitle(gp);
      const head = `<tr><th>${esc(title || 'Player')}</th>${labels.map((l, i) => `<th title="${esc(desc[i] || '')}">${esc(l)}</th>`).join('')}</tr>`;
      let ath = gp.athletes;
      const rows = [];
      const rowFor = a => {
        const pos = a.athlete?.position?.abbreviation || a.position?.abbreviation || '';
        const star = g.league === 'nhl' && g.state === 'post' ? nhlStarMap(g)[String(a.athlete?.id)] : null;
        const name = `${playerLink(g.league, a.athlete?.id, esc(a.athlete?.shortName || a.athlete?.displayName))}${pos ? `<span class="pos">${esc(pos)}</span>` : ''}${star ? `<span class="star" title="${esc(star.label)} star">${'★'.repeat(star.n)}</span>` : ''}`;
        if (!a.stats?.length) return `<tr><td class="pl">${name}</td><td colspan="${labels.length}" style="text-align:left"><span class="dnp">${esc(a.reason || 'Did not play')}</span></td></tr>`;
        const extra = der ? der.calc(a.stats) : [];
        const vals = nhl ? nhl.pick(a.stats) : [...a.stats, ...extra];
        return `<tr><td class="pl">${name}</td>${vals.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`;
      };
      if (fam(g.league) === 'nba') {
        const st = ath.filter(a => a.starter), bn = ath.filter(a => !a.starter);
        rows.push(`<tr class="divider"><td colspan="${labels.length + 1}">Starters</td></tr>`, ...st.map(rowFor));
        if (bn.length) rows.push(`<tr class="divider"><td colspan="${labels.length + 1}">Bench</td></tr>`, ...bn.map(rowFor));
      } else rows.push(...ath.map(rowFor));
      if (gp.totals?.length && !nhl) {
        const extra = der ? der.calc(gp.totals) : [];
        rows.push(`<tr class="total"><td>Team</td>${[...gp.totals, ...extra].map(v => `<td>${esc(v)}</td>`).join('')}</tr>`);
      }
      return `${fam(g.league) !== 'nba' ? `<div class="grp-title">${esc(title)}</div>` : ''}<div class="tablewrap"><table><thead>${head}</thead><tbody>${rows.join('')}</tbody></table></div>`;
    }).join('');
    return `<div class="box"><div class="teamhead">${teamLink(g.league, p.team, img(logoOf(p.team), 'logo', p.team?.abbreviation) + esc(p.team?.displayName))}</div>${groups}</div>`;
  });
  return (g.league === 'nhl' ? nhlThreeStars(g) : '') + teams.join('') + (fam(g.league) === 'nba' ? `<div class="note">TS% (true shooting) and eFG% (effective field goal) are calculated from the box score.</div>` : '')
    + (g.league === 'nhl' ? nhlLinesBox(g) + nhlScratchNote(g) : '');
}

/* ---------- Team stats ---------- */
function orderedTeams(g){
  const ts = g.s.boxscore?.teams || [];
  const a = ts.find(t => String(t.team?.id) === String(g.away?.team?.id)) || ts[0];
  const h = ts.find(t => String(t.team?.id) === String(g.home?.team?.id)) || ts[1];
  return [a, h];
}
function cmpRow(label, av, hv, opts={}){
  const a = num(String(av).split('-')[0]), h = num(String(hv).split('-')[0]);
  let bar = '';
  if (a != null && h != null && a + h > 0 && !opts.noBar && !opts.sub) {
    let pa = a / (a + h);
    if (opts.lowerBetter) pa = 1 - pa;
    bar = `<div class="bar"><span style="width:${(pa*100).toFixed(1)}%;background:var(--ac)"></span><span style="width:${((1-pa)*100).toFixed(1)}%;background:var(--hc)"></span></div>`;
  }
  const sub = opts.sub ? ' sub' : ''; // a breakdown of the row above: smaller, no bar
  return `<div class="v va${sub}">${esc(av)}</div><div class="lbl${sub}">${esc(label)}</div><div class="v${sub}">${esc(hv)}</div>${bar || '<div class="bar nobar"></div>'}`;
}
function cmpHead(g){
  return `<div class="cmp-head"><span style="display:flex;gap:8px;align-items:center">${img(logoOf(g.away?.team),'logo')}${esc(g.away?.team?.abbreviation)}</span><span></span><span style="display:flex;gap:8px;align-items:center">${esc(g.home?.team?.abbreviation)}${img(logoOf(g.home?.team),'logo')}</span></div>`;
}
function renderTeamStats(g){
  const [a, h] = orderedTeams(g);
  if (!a || !h || !(a.statistics || []).length) return `<div class="empty">Team stats aren't available yet.</div>`;
  const vars = `style="--ac:${g.ac};--hc:${g.hc}"`;
  if (isSoccer(g.league)) return soccerTeamStats(g, a, h, vars) || `<div class="empty">Team stats aren't available yet.</div>`;
  let out = '';
  if (fam(g.league) === 'nba') out += nbaAdvanced(g, a, h, vars);
  if (a.statistics[0]?.stats) {
    // Grouped (MLB): batting / pitching / fielding
    const groups = a.statistics.map((ga, i) => {
      const gh = h.statistics.find(x => x.name === ga.name) || h.statistics[i] || { stats:[] };
      const rows = (ga.stats || []).filter(st => st.displayValue !== '' && !['GP','G'].includes(st.abbreviation)).map(st => {
        const hv = (gh.stats || []).find(x => x.name === st.name)?.displayValue ?? '';
        return cmpRow(st.displayName || st.abbreviation || st.name, st.displayValue, hv, { noBar:true });
      }).join('');
      return rows ? `<div class="box"><h3>${esc(grpTitle(ga))}</h3>${cmpHead(g)}<div class="cmp" ${vars}>${rows}</div></div>` : '';
    }).join('');
    out += `<div class="two">${groups}</div>`;
  } else {
    const lowerBetter = /turnover|foul|penalt|sack|interception|fumble|giveaway/i;
    const rows = a.statistics.map(st => {
      const hv = (h.statistics || []).find(x => x.name === st.name)?.displayValue ?? '';
      const pctLike = /pct|percent|%/i.test(st.name + st.label);
      return cmpRow(st.label || st.name, st.displayValue, hv, { lowerBetter:lowerBetter.test(st.name + st.label), noBar:pctLike && false })
        + (g.league === 'nhl' && st.name === 'shotsTotal' ? nhlShotPeriodRows(g, a, h) : '');
    }).join('');
    out += `<div class="box"><h3>Team stats</h3>${cmpHead(g)}<div class="cmp" ${vars}>${rows}</div></div>`;
  }
  return out;
}
function nbaAdvanced(g, a, h, vars){
  const pick = (t) => {
    const by = n => (t.statistics || []).find(s => s.name === n)?.displayValue ?? '';
    const pair = n => String(by(n)).split('-').map(Number);
    const [fgm, fga] = pair('fieldGoalsMade-fieldGoalsAttempted');
    const [tpm] = pair('threePointFieldGoalsMade-threePointFieldGoalsAttempted');
    const [ftm, fta] = pair('freeThrowsMade-freeThrowsAttempted');
    const oreb = Number(by('offensiveRebounds')), dreb = Number(by('defensiveRebounds'));
    const tov = Number(by('totalTurnovers') || by('turnovers'));
    const c = g.byId(t.team?.id);
    return { fgm, fga, tpm, ftm, fta, oreb, dreb, tov, pts:Number(scoreOf(c?.score)) };
  };
  const A = pick(a), Hm = pick(h);
  if (!A.fga || !Hm.fga) return '';
  const calc = (x, o) => {
    const poss = x.fga + 0.44 * x.fta - x.oreb + x.tov;
    return { poss, ortg:100 * x.pts / poss, efg:(x.fgm + 0.5 * x.tpm) / x.fga, ts:x.pts / (2 * (x.fga + 0.44 * x.fta)),
      tovp:x.tov / poss, orbp:x.oreb / (x.oreb + o.dreb), ftr:x.ftm / x.fga };
  };
  const ca = calc(A, Hm), ch = calc(Hm, A);
  const pace = (ca.poss + ch.poss) / 2;
  const rows = [
    cmpRow('Possessions (est.)', ca.poss.toFixed(1), ch.poss.toFixed(1), { noBar:true }),
    cmpRow('Offensive rating', ca.ortg.toFixed(1), ch.ortg.toFixed(1)),
    cmpRow('eFG%', pct(ca.efg), pct(ch.efg)),
    cmpRow('True shooting %', pct(ca.ts), pct(ch.ts)),
    cmpRow('Turnover %', pct(ca.tovp), pct(ch.tovp), { lowerBetter:true }),
    cmpRow('Off. rebound %', pct(ca.orbp), pct(ch.orbp)),
    cmpRow('FT rate (FTM/FGA)', ca.ftr.toFixed(3), ch.ftr.toFixed(3)),
  ].join('');
  return `<div class="box"><h3>Advanced <span class="sub">Four Factors · pace ≈ ${pace.toFixed(1)} possessions</span></h3>${cmpHead(g)}<div class="cmp" ${vars}>${rows}</div>
    <div class="note">Calculated from the box score. Rating = points per 100 possessions.</div></div>`;
}

/* ---------- Win probability ---------- */
function winProb(g){
  const wp = (g.s.winprobability || []).filter(p => isFinite(p.homeWinPercentage));
  if (wp.length < 2) return '';
  const n = wp.length, W = 1000, Hh = 200, mid = Hh / 2;
  const xs = i => i / (n - 1) * W, ys = v => (1 - v) * Hh;
  const line = wp.map((p, i) => `${i ? 'L' : 'M'}${xs(i).toFixed(1)},${ys(p.homeWinPercentage).toFixed(1)}`).join('');
  const area = `${line}L${W},${mid}L0,${mid}Z`;
  // period of each point, from the plays the points refer to
  const football = footballGame(g);
  const perOf = football ? new Map(football.plays.map(p => [p.id, p.period]))
    : new Map((g.s.plays || []).map(p => [String(p.id), periodNumber(p.period?.number)]));
  const pers = wp.map(p => perOf.get(String(p.playId)) ?? null);
  for (let i = 1; i < n; i++) if (pers[i] == null) pers[i] = pers[i - 1];
  // Periods only move forward. ESPN sometimes logs a play late (a 1st-quarter turnover among 2nd-quarter points), and
  // one stray point would split a period in two: ignore a step back, and a jump ahead that the next points don't keep.
  for (let i = 1; i < n; i++) {
    const prev = pers[i - 1];
    if (prev == null || pers[i] == null) continue;
    if (pers[i] < prev) pers[i] = prev;
    else if (pers[i] > prev && pers.slice(i + 1, i + 3).some(v => v != null && v < pers[i])) pers[i] = prev;
  }
  const label = fam(g.league) === 'nba' ? nbaPer : g.league === 'nhl' ? (x => x <= 3 ? `P${x}` : nhlPerLabel(x)) : g.league === 'mlb' ? ordinal : footballQuarter;
  const segs = [];
  pers.forEach((p, i) => { if (p != null && (!segs.length || segs[segs.length - 1].p !== p)) segs.push({ p, i }); });
  const dividers = segs.slice(1).map(sg => `<line x1="${xs(sg.i)}" x2="${xs(sg.i)}" y1="0" y2="${Hh}" stroke="var(--border)" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join('');
  const perLabels = g.league === 'mlb' ? '' : segs.map((sg, k) => {
    const a = sg.i / (n - 1), b = (k + 1 < segs.length ? segs[k + 1].i : n - 1) / (n - 1);
    return b - a > .06 ? `<span style="left:${((a + b) / 2 * 100).toFixed(1)}%">${esc(label(sg.p))}</span>` : '';
  }).join('');
  const last = wp[n - 1].homeWinPercentage;
  const lead = last >= 0.5 ? { c:g.home, col:g.hc, v:last } : { c:g.away, col:g.ac, v:1 - last };
  const ha = g.home?.team?.abbreviation, aa = g.away?.team?.abbreviation;
  return `<div class="box"><h3>Win probability <span class="wpnow" style="--tc:${lead.col}">${esc(lead.c?.team?.abbreviation)} ${pct(lead.v, 1)}</span></h3>
    <div class="wp">
      <svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none" role="img" aria-label="Win probability: ${esc(lead.c?.team?.abbreviation)} ${pct(lead.v, 1)}">
        <defs><clipPath id="wpTop"><rect x="0" y="0" width="${W}" height="${mid}"/></clipPath><clipPath id="wpBot"><rect x="0" y="${mid}" width="${W}" height="${mid}"/></clipPath></defs>
        <path d="${area}" fill="${g.hc}" fill-opacity=".45" clip-path="url(#wpTop)"/>
        <path d="${area}" fill="${g.ac}" fill-opacity=".45" clip-path="url(#wpBot)"/>
        ${dividers}
        <line x1="0" x2="${W}" y1="${mid}" y2="${mid}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
        <path d="${line}" fill="none" stroke="var(--text)" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      </svg>
      <span class="wptag top" style="--tc:${g.hc}">${esc(ha)}</span><span class="wptag bot" style="--tc:${g.ac}">${esc(aa)}</span>
      <span class="wp50">50%</span>
      <span class="wpdot" style="left:100%;top:${((1 - last) * 100).toFixed(1)}%;--tc:${lead.col}"></span>
    </div>
    ${perLabels ? `<div class="wpper">${perLabels}</div>` : ''}</div>`;
}

/* ---------- Leaders ---------- */
function leaders(g){
  const L = g.s.leaders || [];
  if (!L.length) return '';
  // my team first, like the other two-column boxes; otherwise away, then home
  const cols = [g.away, g.home].sort((a, b) => isMine(g.league, b?.team?.id) - isMine(g.league, a?.team?.id)).map(c => {
    const t = L.find(x => String(x.team?.id) === String(c?.team?.id));
    if (!t || !(t.leaders || []).length) return '';
    const rows = t.leaders.slice(0, 4).map(cat => {
      const top = cat.leaders?.[0];
      if (!top) return '';
      return `<div class="leader">${img(top.athlete?.headshot?.href, 'hs', '')}<div><div class="cat">${esc(cat.displayName || cat.name)}</div><div class="who">${playerLink(g.league, top.athlete?.id, esc(top.athlete?.displayName))}</div></div><div class="small num">${esc(top.displayValue)}</div></div>`;
    }).join('');
    return `<div><div class="teamhead" style="font-size:14px">${teamLink(g.league, c?.team, img(logoOf(c?.team), 'logo') + esc(c?.team?.shortDisplayName || c?.team?.displayName || c?.team?.name || c?.team?.abbreviation || ''))}</div><div class="leaders">${rows}</div></div>`;
  });
  if (!cols.join('')) return '';
  return `<div class="box"><h3>Top performers</h3><div class="two">${cols.join('')}</div></div>`;
}
function seasonLeaderRow(label, name, value, rank, out){
  return `<li><div class="top"><span class="small">${esc(label)}</span>${rank ? `<span class="lrk season-leader-right">${esc(rank)}</span>` : ''}</div>
    <div class="top"><span class="season-leader-name"><span class="nm">${esc(name)}</span>${out ? ' <span class="tagx out">Out</span>' : ''}</span>
      <b class="num season-leader-right">${esc(value)}</b></div></li>`;
}

/* ---------- Scoring summary ---------- */
function teamLogoById(g, id){ return logoOf(g.byId(id)?.team); }
const FB_SCORE = { touchdown:'TD', 'field-goal':'FG', safety:'Safety' };
const footballQuarter = n => n == null ? '' : n <= 4 ? `Q${n}` : n === 5 ? 'OT' : `${n - 4}OT`;
const footballPlayClock = p => [footballQuarter(p.period), p.clock].filter(Boolean).join(' ');
const footballPlayScore = p => `${esc(p.score.away ?? '')}–${esc(p.score.home ?? '')}`;
function footballScoringSummary(g){
  const { scoringPlays } = footballGame(g);
  if (!scoringPlays.length) return '';
  return scoringBox(g, scoringPlays.map(p => {
    const label = FB_SCORE[p.scoringKind] || p.scoringLabel;
    const tag = label ? `<span class="gstr">${esc(label)}</span>` : '';
    return `<li class="scoring"><span class="clk">${esc(footballPlayClock(p))}</span>${img(teamLogoById(g, p.scoringTeamId), '', '')}<span class="txt">${tag}${esc(p.text)}</span><span class="scr">${footballPlayScore(p)}</span></li>`;
  }).join(''));
}
function scoringSummary(g){
  if (fam(g.league) === 'nfl') return footballScoringSummary(g);
  let list = [];
  if (g.league === 'mlb') list = (g.s.plays || []).filter(p => p.scoringPlay && p.type?.type === 'play-result' || (p.scoringPlay && p.summaryType !== 'P'));
  else if (isHockey(g.league)) return hockeyScoringSummary(g);
  else if (isSoccer(g.league)) return soccerScoringSummary(g);
  else return '';
  if (!list.length) return '';
  const per = p => g.league === 'mlb' ? `${p.period?.type === 'Bottom' ? 'Bot' : 'Top'} ${ordinal(p.period?.number || 0)}`
    : `Q${p.period?.number}${p.clock?.displayValue ? ' ' + p.clock.displayValue : ''}`;
  const seen = new Set();
  const items = list.filter(p => { const k = p.id; if (seen.has(k)) return false; seen.add(k); return true; }).map(p =>
    `<li class="scoring"><span class="clk">${esc(per(p))}</span>${img(teamLogoById(g, p.team?.id), '', '')}<span class="txt">${esc(p.text)}</span><span class="scr">${playScore(g, p)}</span></li>`).join(''); // plain list: the goal light is for the play-by-play
  return scoringBox(g, items);
}
// Soccer, from the model: every goal, own goals included (the texts carry the score)
function soccerScoringSummary(g){
  const list = (soccerGame(g)?.plays || []).filter(p => p.scoring);
  if (!list.length) return '';
  return scoringBox(g, list.map(p => `<li class="scoring"><span class="clk">${esc(soccerClk(p))}</span>${img(teamLogoById(g, p.teamId ?? undefined), '', '')}<span class="txt">${esc(p.text)}</span><span class="scr"></span></li>`).join(''));
}
const scoringBox = (g, items) => `<div class="box"><h3>Scoring summary <span class="sub">${esc(g.away?.team?.abbreviation)}–${esc(g.home?.team?.abbreviation)}</span></h3><ul class="plays">${items}</ul></div>`;
// Hockey, from the model: every goal, the shootout's too (they carry no running score)
function hockeyScoringSummary(g){
  const m = hockeyGame(g), seen = new Set();
  const list = (m?.plays || []).filter(p => p.kind === 'goal' && !seen.has(p.id) && seen.add(p.id));
  if (!list.length) return '';
  return scoringBox(g, list.map(p => `<li class="scoring"><span class="clk">${esc(hockeyClk(m, p))}</span>${img(teamLogoById(g, p.team || undefined), '', '')}<span class="txt">${hockeyGoalTag(p)}${esc(p.text)}</span><span class="scr">${hockeyPlayScore(p)}</span></li>`).join(''));
}

function renderSummary(g){
  return [g.league === 'nhl' ? nhlThreeStars(g) : '', g.league === 'nhl' ? nhlChancesBox(g) : '', g.league === 'nhl' ? nhlInsights(g) : '', fam(g.league) === 'nfl' ? fbInsights(g) : fam(g.league) === 'nba' ? ballInsights(g) : g.league === 'mlb' ? baseInsights(g) : isSoccer(g.league) ? soccerInsights(g) : '', winProb(g), scoringSummary(g), g.league === 'nhl' ? nhlPenaltySummary(g) : '', g.league === 'nhl' ? nhlStreaks(g) : pxFamily(g.league) ? pxStreaks(g) : '', g.league === 'nhl' ? nhlMilestones(g) : '', leaders(g)].filter(Boolean).join('') || `<div class="empty">No summary available.</div>`;
}

/* ---------- Play-by-play ---------- */
// Hockey goals: 'mine' when my team scores, 'opp' when the team I'm up against does, null otherwise
function goalKind(g, p){
  return p.scoringPlay && isHockey(g.league) ? teamGoalKind(g, p.team?.id) : null;
}
function teamGoalKind(g, teamId){
  if (isMine(g.league, teamId)) return 'mine';
  return [g.away, g.home].some(c => isMine(g.league, c?.team?.id)) ? 'opp' : null;
}
const footballGoalKind = (g, p) => p.scoring && FB_SCORE_WORD[p.scoringKind] ? teamGoalKind(g, p.scoringTeamId) : null;
// Football: my defense takes the ball away (Local bias on): { team, what } for an interception or a fumble it recovers.
// Returns for a touchdown already celebrate as touchdowns; the offense recovering its own fumble isn't a takeaway.
function localTakeaway(g, p){
  if (footballGoalKind(g, p)) return null;
  const label = fbPlayLabel(g, p);
  const what = /^Interception\b/.test(label) ? 'interception' : /^Fumble\b/.test(label) && !/\(own\)/i.test(p.label) ? 'fumble recovery' : '';
  if (!what) return null;
  const offense = p.possessionTeamId;
  const d = [g.away, g.home].find(c => c?.team?.id != null && String(c.team.id) !== offense);
  // A fumble names who came up with it; an interception is always the defense's
  if (what === 'fumble recovery' && p.end?.teamId != null && p.end.teamId !== String(d?.team?.id)) return null;
  return d && offense && isMine(g.league, d.team.id) ? { team:d.team, what } : null;
}
const teamTint = (g, c) => hexColor(c?.team?.color) || TEAMS.find(t => t.league === g.league && String(t.id) === String(c?.team?.id))?.color || '#e00000';
function goalBanner(g, teamId, what = 'goal'){
  const c = g.byId(teamId);
  return `<span class="goal-banner"><span class="goal-light" aria-hidden="true"></span>${esc(c?.team?.shortDisplayName || c?.team?.name || '')} ${esc(what)}!</span>`;
}
function isNeutralPlay(label, text, scoring){
  if (scoring) return false;
  const type = label.trim();
  const officialTimeout = /^(?:(?:official|referee)(?:'s)?|tv|media|commercial|injury) time[ -]?out\b/i;
  if (officialTimeout.test(type) || officialTimeout.test(text.trimStart())) return true;
  if (/^(?:two[- ]minute (?:warning|timeout)|halftime|coin toss|ref-initiated review(?: \([^)]*\))?)$/i.test(type)) return true;
  return /^(?:start|end)(?: of)? (?:[1-4](?:st|nd|rd|th) )?(?:period|quarter|half|game|match|regulation|regular time|overtime|shootout|inning)$/i.test(type)
    || /^(?:period|quarter|game|shootout|inning) (?:start|end)$/i.test(type);
}
function fbTimeoutTeam(g, p){
  const abbr = p.stoppage?.callerAbbr;
  return abbr ? [g.away, g.home].find(c => String(c?.team?.abbreviation || '').toUpperCase() === abbr) || null : null;
}
function playRow(g, p, clk){
  const neutral = isNeutralPlay(p.type?.text || '', p.text || '', p.scoringPlay);
  const logo = neutral ? '' : teamLogoById(g, p.team?.id);
  const gk = goalKind(g, p), banner = gk === 'mine' ? goalBanner(g, p.team?.id) : '';
  return playEntry(g, p.id, p.text, clk, playScore(g, p), { scoring:p.scoringPlay, logo, gk, banner });
}
// Basketball: the team on the play (none for period ends and official timeouts)
function basketballPlayRow(g, p, clk = basketballClk(p)){
  const logo = isNeutralPlay(p.label, p.text, p.scoring) ? '' : teamLogoById(g, p.teamId ?? undefined);
  return playEntry(g, p.id, p.text, clk, basketballPlayScore(p), { scoring:p.scoring, logo, gk:null, banner:'' });
}
function footballPlayRow(g, p){
  // A stoppage can carry the current possession without being a team's play.
  const neutral = isNeutralPlay(p.label, p.text, p.scoring);
  const caller = neutral ? null : fbTimeoutTeam(g, p);
  const logo = neutral ? '' : caller ? logoOf(caller.team) : teamLogoById(g, p.possessionTeamId ?? p.scoringTeamId);
  const down = !neutral && p.start?.downDistanceText && !/kickoff|timeout|end of|extra point/i.test(p.label) ? p.start.downDistanceText : '';
  const poss = neutral ? '' : caller ? caller.team?.abbreviation : g.byId(p.possessionTeamId)?.team?.abbreviation;
  const dd = poss || down ? `<span class="dd">${poss ? `<b>${esc(poss)}</b>` : ''}${poss && down ? ' · ' : ''}${esc(down)}</span>` : '';
  const gk = footballGoalKind(g, p), banner = gk === 'mine' ? goalBanner(g, p.scoringTeamId, FB_SCORE_WORD[p.scoringKind].toLowerCase()) : '';
  return playEntry(g, p.id, p.text, footballPlayClock(p), footballPlayScore(p), {
    scoring:p.scoring, logo, gk, banner, pick:localTakeaway(g, p), detail:fbPlayTag(g, p) + dd,
  });
}
function playEntry(g, id, text, clk, score, { scoring, logo, gk, banner, pick, detail = '' }){
  const isNew = id != null && view.fresh?.has(String(id));
  return `<li class="${scoring ? 'scoring' : ''}${gk ? ' goal-' + gk : ''}${pick ? ' pick-mine' : ''}${isNew ? ' new' : ''}"${pick ? ` style="--pc:${teamTint(g, pick)}"` : ''}><span class="clk">${esc(clk)}</span>${img(logo, '', '')}<span class="txt">${banner}${pick ? `<span class="pick-banner">${esc(pick.team?.shortDisplayName || pick.team?.name || '')} ${pick.what}!</span>` : ''}${detail}${esc(text)}</span><span class="scr">${score}</span></li>`;
}
function periodChips(periods, label){
  const valid = [...new Set(periods.map(periodNumber).filter(n => n !== null))];
  return `<div class="pchips"><button class="chip" data-period="all" aria-pressed="${view.period==='all'}">All</button>${valid.map(n =>
    `<button class="chip" data-period="${esc(n)}" aria-pressed="${String(view.period)===String(n)}">${esc(label(n))}</button>`).join('')}</div>`;
}
const nbaPer = value => {
  const n = periodNumber(value);
  return n == null ? '' : n <= 4 ? `Q${n}` : n === 5 ? 'OT' : `${n-4}OT`;
};
/* NHL periods: 1–3, then OT; in the regular season period 5 is the shootout, in the playoffs it's 2OT and so on.
   ESPN's NHL clock is time elapsed in the period. */
// Line score columns past regulation (the game page's season type decides shootout or more overtime)
const nhlPerLabel = n => n <= 3 ? String(n) : n === 4 ? 'OT' : view.s?.header?.season?.type === 3 ? `${n-3}OT` : 'SO';
/* ---------- Hockey plays, from the model ---------- */
const HOCKEY_GOAL_STR = { pp:'Power-play goal', sh:'Shorthanded goal', en:'Empty-net goal' };
const hockeyGoalTag = p => { const label = p.kind === 'goal' ? HOCKEY_GOAL_STR[p.strength] : null; return label ? `<span class="gstr">${esc(label)}</span>` : ''; };
// The running score after a play; the shootout's plays carry none
const hockeyPlayScore = p => p.shootout || p.score.away == null || p.score.home == null ? '' : `${p.score.away}–${p.score.home}`;
// Period starts and ends, the end of the game, official and TV timeouts: no team
const hockeyNeutral = p => isNeutralPlay(p.label, p.text, p.kind === 'goal');
// A goal: 'mine' when my team scores, 'opp' when the team I'm up against does, null otherwise
function hockeyGoalKind(g, p){
  if (p.kind !== 'goal') return null;
  if (isMine(g.league, p.team)) return 'mine';
  return [g.away, g.home].some(c => isMine(g.league, c?.team?.id)) ? 'opp' : null;
}
// One play-by-play row. The logo is the team ESPN credits (a block: the blocking team's).
function hockeyPlayRow(g, p, clk = hockeyClk(hockeyGame(g), p)){
  const logo = hockeyNeutral(p) ? '' : teamLogoById(g, hockeyStatTeam(p) || undefined);
  const gk = hockeyGoalKind(g, p);
  const tag = g.league === 'nhl' && p.penalty ? `<span class="penl">Penalty · ${esc(hockeyPenLabel(p.penalty))}</span>` : hockeyGoalTag(p);
  return `<li class="${p.kind === 'goal' ? 'scoring' : ''}${gk ? ' goal-' + gk : ''}${view.fresh?.has(p.id) ? ' new' : ''}"><span class="clk">${esc(clk)}</span>${img(logo, '', '')}<span class="txt">${gk === 'mine' ? goalBanner(g, p.team) : ''}${tag}${esc(p.text)}</span><span class="scr">${hockeyPlayScore(p)}</span></li>`;
}
// During a shootout ESPN's play scores count shootout goals, not the game score: leave them out.
function playScore(g, p){
  return `${esc(p.awayScore ?? '')}–${esc(p.homeScore ?? '')}`;
}
const NHL_SKIP = /^(Stoppage|Period Start|Shootout Start)$/;
function renderPlays(g){
  const live = g.state === 'in';
  if (fam(g.league) === 'nfl') {
    const m = footballGame(g), drives = live ? [...m.drives].reverse() : m.drives;
    if (!drives.some(d => d.plays.length) && m.plays.length) {
      const plays = live ? [...m.plays].reverse() : m.plays;
      return `<div class="box"><ul class="plays">${plays.map(p => footballPlayRow(g, p)).join('')}</ul></div>`;
    }
    if (!drives.length) return `<div class="empty">No plays yet.</div>`;
    return `<div>${drives.map((dr, i) => {
      const id = dr.id == null ? `d-index-${live ? drives.length - 1 - i : i}` : 'd' + dr.id;
      const open = view.open.has(id) || (live && i === 0 && !view.open.has('closed-' + id));
      const plays = live ? [...dr.plays].reverse() : dr.plays, team = g.byId(dr.teamId)?.team;
      // A drive that ended in my defense's takeaway: its header takes my team's color
      const pick = dr.scored ? null : plays.map(p => localTakeaway(g, p)).find(Boolean);
      return `<details class="drive ${dr.scored ? 'score' : ''}${pick ? ' pick-mine' : ''}" data-id="${esc(id)}" ${open ? 'open' : ''}${pick ? ` style="--pc:${teamTint(g, pick)}"` : ''}>
        <summary>${img(logoOf(team), 'logo', team?.abbreviation)}<div><div class="res">${esc(fbDriveResult(g, dr) || dr.label || dr.result || (dr.current ? 'In progress' : ''))}</div>
        <div class="ds">${esc([dr.description, dr.start?.spot && 'from ' + dr.start.spot].filter(Boolean).join(' · '))}</div></div><span class="small">${esc(footballQuarter(dr.plays[0]?.period ?? dr.start?.period))}</span></summary>
        <ul class="plays">${plays.map(p => footballPlayRow(g, p)).join('')}</ul></details>`;
    }).join('')}</div>`;
  }
  if (fam(g.league) === 'nba') {
    const all = basketballGame(g)?.plays || [];
    if (!all.length) return `<div class="empty">No plays yet.</div>`;
    const periods = all.map(p => p.period);
    let list = view.period === 'all' ? all : all.filter(p => p.period === Number(view.period));
    if (live) list = [...list].reverse();
    if (view.period === 'all' && list.length > 400) list = live ? list.slice(0, 400) : list;
    return `<div class="box">${periodChips(periods, basketballPer)}<ul class="plays">${list.map(p => basketballPlayRow(g, p)).join('')}</ul></div>`;
  }
  if (isSoccer(g.league)) {
    const all = soccerGame(g)?.plays || [];
    if (!all.length) return `<div class="empty">No plays yet.</div>`;
    // Key events by default; All adds every shot, foul, corner and offside from ESPN's commentary
    const show = view.soccerShow || 'key', shown = show === 'all' ? all : all.filter(p => p.key);
    const chips = all.some(p => !p.key) ? `<div class="pchips">${[['key', 'Key events'], ['all', 'All']].map(([k, label]) =>
      `<button class="chip" data-soccer-show="${k}" aria-pressed="${show === k}">${label}</button>`).join('')}</div>` : '';
    const list = live ? [...shown].reverse() : shown;
    return `<div class="box">${chips}${list.length ? `<ul class="plays">${list.map(p => soccerPlayRow(g, p)).join('')}</ul>`
      : '<div class="empty">No key events yet.</div>'}</div>`;
  }
  if (isHockey(g.league)) {
    const m = hockeyGame(g), all = (m?.plays || []).filter(p => !NHL_SKIP.test(p.label));
    if (!all.length) return `<div class="empty">No plays yet.</div>`;
    const periods = all.map(p => p.period);
    let list = view.period === 'all' ? all : all.filter(p => p.period === Number(view.period));
    if (live) list = [...list].reverse();
    return `<div class="box">${periodChips(periods, n => hockeyPerName(m, n))}<ul class="plays">${list.map(p => hockeyPlayRow(g, p)).join('')}</ul></div>`;
  }
  // MLB: grouped by half-inning, each at-bat expandable to its pitches
  const all = g.s.plays || [];
  if (!all.length) return `<div class="empty">No plays yet.</div>`;
  const pitchesByAB = {};
  all.forEach(p => { if (p.summaryType === 'P' && p.atBatId) (pitchesByAB[p.atBatId] ||= []).push(p); });
  const skip = new Set(['start-batterpitcher', 'end-batterpitcher', 'start-inning', 'end-inning']);
  const events = all.filter(p => p.summaryType !== 'P' && !skip.has(p.type?.type) && p.text);
  const halves = [];
  events.forEach(p => {
    const key = `${p.period?.type}-${p.period?.number}`;
    let h = halves[halves.length - 1];
    if (!h || h.key !== key) halves.push(h = { key, label:`${p.period?.type === 'Bottom' ? 'Bottom' : 'Top'} ${ordinal(p.period?.number || 0)}`, items:[] });
    h.items.push(p);
  });
  if (live) { halves.reverse(); halves.forEach(h => h.items.reverse()); }
  const used = new Set();
  return `<div class="box">${halves.map(h => `<div class="half">${esc(h.label)}</div><ul class="plays">${h.items.map(p => {
    const pitches = p.type?.type === 'play-result' && p.atBatId && !used.has(p.atBatId) ? (used.add(p.atBatId), pitchesByAB[p.atBatId] || []) : [];
    const id = 'ab' + p.id;
    const body = pitches.length
      ? `<details class="ab" data-id="${esc(id)}" ${view.open.has(id) ? 'open' : ''}><summary>${esc(p.text)} <span class="small">· ${pitches.length} pitch${pitches.length === 1 ? '' : 'es'}</span></summary>
         <ol class="pitchlist">${pitches.map(pi => `<li>${esc(pi.type?.text)}${pi.pitchType?.text ? ` · ${esc(pi.pitchType.text)}` : ''}${pi.pitchVelocity ? ` ${esc(pi.pitchVelocity)} mph` : ''}</li>`).join('')}</ol></details>`
      : esc(p.text);
    const logo = isNeutralPlay(p.type?.text || '', p.text || '', p.scoringPlay) ? '' : teamLogoById(g, p.team?.id);
    return `<li class="${p.scoringPlay ? 'scoring' : ''}"><span class="clk">${esc(p.outs != null ? p.outs + ' out' : '')}</span>${img(logo, '', '')}<span class="txt">${body}</span><span class="scr">${esc(p.awayScore ?? '')}–${esc(p.homeScore ?? '')}</span></li>`;
  }).join('')}</ul>`).join('')}</div>`;
}
