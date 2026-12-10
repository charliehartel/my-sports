/* Team stats */
function statIndex(cats){
  const ix = {};
  for (const c of cats || []) for (const s of c.stats || []) (ix[c.name] ||= {})[s.name] = s;
  return ix;
}
function teamTiles(){
  const r = tview.stats?.results || {};
  const S = statIndex(r.stats?.categories), O = statIndex(r.opponent);
  const pp = tview.stats?.pointsPerGame;
  const v = (ix, c, n) => ix[c]?.[n]?.value;
  const d = (ix, c, n) => ix[c]?.[n]?.displayValue;
  const fix = (x, n=1) => x == null || !isFinite(x) ? null : x.toFixed(n);
  const L = tview.league, tiles = [];
  const add = (label, value, tip='') => { if (value != null && value !== '') tiles.push({ label, value, tip }); };
  if (fam(L) === 'nba') {
    const o = S.offensive || {};
    const tot = n => o[n]?.value;
    const poss = tot('fieldGoalsAttempted') + 0.44 * tot('freeThrowsAttempted') - tot('offensiveRebounds') + tot('turnovers');
    add('Points / game', d(S, 'offensive', 'avgPoints'));
    if (pp) { add('Allowed / game', fix(pp.pa)); add('Point diff / game', (pp.pf - pp.pa >= 0 ? '+' : '') + fix(pp.pf - pp.pa)); }
    add('Offensive rating', fix(100 * tot('points') / poss), 'Points per 100 possessions (estimated from season totals)');
    add('True shooting %', fix(100 * tot('points') / (2 * (tot('fieldGoalsAttempted') + 0.44 * tot('freeThrowsAttempted')))));
    add('eFG%', fix(100 * (tot('fieldGoalsMade') + 0.5 * tot('threePointFieldGoalsMade')) / tot('fieldGoalsAttempted')));
    add('3P%', d(S, 'offensive', 'threePointFieldGoalPct'));
    add('3PA / game', d(S, 'offensive', 'avgThreePointFieldGoalsAttempted'));
    add('Assists / game', d(S, 'offensive', 'avgAssists'));
    add('Rebounds / game', d(S, 'general', 'avgRebounds'));
    add('Turnover %', fix(100 * tot('turnovers') / poss), 'Turnovers per 100 possessions');
    add('AST/TO', d(S, 'general', 'assistTurnoverRatio'));
  } else if (fam(L) === 'nfl') {
    const gp = v(S, 'passing', 'teamGamesPlayed') || v(S, 'general', 'gamesPlayed');
    add('Points / game', d(S, 'scoring', 'totalPointsPerGame'));
    add('Allowed / game', d(O, 'scoring', 'totalPointsPerGame'));
    add('Yards / game', fix(v(S, 'rushing', 'totalYards') / gp));
    add('Allowed yds / game', fix(v(O, 'rushing', 'totalYards') / gp));
    add('Yards / play', fix(v(S, 'rushing', 'totalYards') / v(S, 'rushing', 'totalOffensivePlays'), 2));
    add('Allowed yds / play', fix(v(O, 'rushing', 'totalYards') / v(O, 'rushing', 'totalOffensivePlays'), 2));
    add('3rd down %', fix(v(S, 'miscellaneous', 'thirdDownConvPct')));
    add('Red zone TD %', fix(v(S, 'miscellaneous', 'redzoneTouchdownPct')));
    add('Turnover margin', d(S, 'miscellaneous', 'turnOverDifferential'));
    add('Sacks / allowed', v(S, 'defensive', 'sacks') != null ? `${d(S, 'defensive', 'sacks')} / ${d(S, 'passing', 'sacks')}` : null);
  } else if (L === 'nhl') {
    // values and NHL ranks from every team's season stats (1st = best; for allowed, against and PIM, 1st = fewest)
    const lg = tview.nhlL, me = lg?.[String(tview.id)];
    const gp = v(S, 'general', 'games'), own = me || {
      gpg:v(S, 'offensive', 'goals') / gp, gaa:v(S, 'defensive', 'avgGoalsAgainst'), diff:v(S, 'offensive', 'goals') - v(S, 'defensive', 'goalsAgainst'),
      spg:v(S, 'offensive', 'shotsTotal') / gp, sapg:v(S, 'defensive', 'shotsAgainst') / gp, sh:v(S, 'offensive', 'shootingPct'), sv:v(S, 'defensive', 'savePct'),
      pp:v(S, 'offensive', 'powerPlayPct'), pk:v(S, 'defensive', 'penaltyKillPct'), fo:v(S, 'offensive', 'faceoffPercent'), pim:v(S, 'penalties', 'penaltyMinutes') / gp };
    const t = (label, k, value, tip = '') => { if (value != null && value !== '' && !/NaN|undefined/.test(String(value))) tiles.push({ label, value, tip, rk:nhlRank(lg, tview.id, k) }); };
    t('Goals / game', 'gpg', fix(own.gpg, 2));
    t('Allowed / game', 'gaa', fix(own.gaa, 2));
    t('Goal diff', 'diff', own.diff == null || !isFinite(own.diff) ? null : (own.diff > 0 ? '+' : '') + Math.round(own.diff));
    t('Shots / game', 'spg', fix(own.spg, 1));
    t('Shots against / game', 'sapg', fix(own.sapg, 1));
    t('Shooting %', 'sh', fix(own.sh, 1));
    t('Save %', 'sv', own.sv == null || !isFinite(own.sv) ? null : own.sv.toFixed(3).replace(/^0/, ''));
    t('Power play %', 'pp', fix(own.pp, 1));
    t('Penalty kill %', 'pk', fix(own.pk, 1));
    t('Faceoff %', 'fo', fix(own.fo, 1));
    t('PIM / game', 'pim', fix(own.pim, 1), 'Penalty minutes per game; ranked from fewest');
  } else {
    const g = v(S, 'batting', 'teamGamesPlayed');
    add('Runs / game', fix(v(S, 'batting', 'runs') / g, 2));
    add('Allowed / game', fix(v(S, 'pitching', 'runs') / g, 2));
    add('AVG / OBP / SLG', [d(S, 'batting', 'avg'), d(S, 'batting', 'onBasePct'), d(S, 'batting', 'slugAvg')].every(Boolean) ? `${d(S, 'batting', 'avg')} / ${d(S, 'batting', 'onBasePct')} / ${d(S, 'batting', 'slugAvg')}` : null);
    add('OPS', d(S, 'batting', 'OPS'));
    add('Home runs', d(S, 'batting', 'homeRuns'));
    add('Stolen bases', d(S, 'batting', 'stolenBases'));
    add('ERA', d(S, 'pitching', 'ERA'));
    add('WHIP', d(S, 'pitching', 'WHIP'));
    add('K / 9', d(S, 'pitching', 'strikeoutsPerNineInnings'));
    add('Fielding %', d(S, 'fielding', 'fieldingPct'));
  }
  return tiles;
}
function renderTeamStatsPage(){
  if (isSoccer(tview.league)) return renderSoccerStats();
  const r = tview.stats?.results || {};
  const cats = r.stats?.categories || [];
  const opp = statIndex(r.opponent);
  const tiles = teamTiles();
  const toolbar = `<div class="toolbar">${seasonSelect(tview.statCurrent, tview.statSeason)}
    <span class="pchips" style="margin:0">${[[2, 'Regular season'], [3, 'Playoffs']].map(([v, l]) => `<button class="chip" data-stype="${v}" aria-pressed="${tview.stype === v}">${l}</button>`).join('')}</span></div>${tview.note ? `<div class="note" style="margin:0 0 12px">${esc(tview.note)}</div>` : ''}`;
  const overall = tview.league === 'nba' ? nbaOverall() : `<div class="box"><h3>Overall <span class="sub">${esc(seasonLabel(tview.league, tview.statSeason))} ${tview.stype === 3 ? 'playoffs' : 'regular season'}</span></h3>
    ${tiles.length ? `<div class="tiles">${tiles.map(t => t.rk ? rankTile(t.label, t.value, t.rk, t.tip) : `<div class="tile" title="${esc(t.tip)}"><div class="tv num">${esc(t.value)}</div><div class="tl">${esc(t.label)}</div></div>`).join('')}</div>` : '<div class="empty">No team stats yet.</div>'}
    ${tiles.some(t => t.rk) ? `<div class="note">Ranks are among all ${Object.keys(tview.nhlL || {}).length} NHL teams; for goals allowed, shots against and penalty minutes, 1st is the fewest.</div>` : ''}
    </div>`;
  const all = cats.length ? `<div class="box"><h3>All team stats <span class="sub">tap a category</span></h3>${cats.map(c => {
      const rows = (c.stats || []).filter(s => s.displayValue !== undefined && !/^(teamGamesPlayed|gamesPlayed|gamesStarted|isQualified)$/.test(s.name));
      if (!rows.length) return '';
      const hasOpp = !!opp[c.name];
      return `<details class="drive acc"><summary><div class="res">${esc(c.displayName || c.name)}</div><span class="small">${rows.length} stats</span></summary>
        <div class="tablewrap" style="margin:0 12px 12px"><table><thead><tr><th>Stat</th><th>${esc(tview.info.abbreviation)}</th>${hasOpp ? '<th>Opponents</th>' : ''}</tr></thead><tbody>
        ${rows.map(s => `<tr><td title="${esc(s.description || '')}">${esc(s.displayName || s.name)}</td><td>${esc(s.displayValue)}</td>${hasOpp ? `<td>${esc(opp[c.name]?.[s.name]?.displayValue ?? '')}</td>` : ''}</tr>`).join('')}
        </tbody></table></div></details>`;
    }).join('')}</div>` : '';
  return toolbar + overall + renderPlayerStats() + all;
}
function playerRows(cat){
  return (cat.leaders || []).map(l => {
    const vals = {};
    for (const g of l.statistics || []) for (const s of g.stats || []) if (!(s.name in vals)) vals[s.name] = s;
    return { id:l.athlete?.id, name:l.athlete?.displayName || '', short:l.athlete?.shortName || l.athlete?.displayName || '', pos:l.athlete?.position?.abbreviation || '', vals };
  });
}
function playerColumns(cat, rows){
  const L = tview.league;
  if (tview.allCols) {
    const seen = new Map();
    rows.forEach(r => Object.values(r.vals).forEach(s => { if (!seen.has(s.name) && !/^(isQualified|teamGamesPlayed)$/.test(s.name)) seen.set(s.name, { key:s.name, label:s.abbreviation || s.shortDisplayName || s.name, tip:s.displayName || s.description || '' }); }));
    return [...seen.values()];
  }
  const spec = PLAYER_COLS[fam(L)]?.[cat.name];
  if (!spec) { tview.allCols = true; return playerColumns(cat, rows); }
  return spec.map(x => {
    const [k, label] = x.split(':');
    if (k.startsWith('=')) { const d = DERIVED[k.slice(1)]; return { key:k, label, tip:d.tip, derived:d }; }
    const any = rows.find(r => r.vals[k]);
    return any ? { key:k, label:label || any.vals[k].abbreviation, tip:any.vals[k].displayName || '' } : null;
  }).filter(Boolean).filter(c => !c.derived || rows.some(r => c.derived.need.every(n => r.vals[n])));
}
function cellValue(r, c){
  if (c.derived) {
    if (!c.derived.need.every(n => r.vals[n])) return { v:null, d:'–' };
    const s = Object.fromEntries(c.derived.need.map(n => [n, r.vals[n].value]));
    const v = c.derived.f(s);
    return isFinite(v) ? { v, d:c.derived.fmt(v) } : { v:null, d:'–' };
  }
  const s = r.vals[c.key];
  return s ? { v:typeof s.value === 'number' ? s.value : num(s.displayValue), d:s.displayValue } : { v:null, d:'–' };
}
function renderPlayerStats(){
  const cats = (tview.players?.results || []).filter(c => (c.leaders || []).length);
  if (!cats.length) return `<div class="box"><h3>Individual</h3><div class="empty">No player stats for this ${tview.stype === 3 ? 'postseason' : 'season'}${tview.stype === 3 ? ' (they may not have made the playoffs)' : ' yet'}.</div></div>`;
  const cat = cats.find(c => c.name === tview.cat) || cats[0];
  const rows = playerRows(cat);
  const cols = playerColumns(cat, rows);
  if (!tview.sort) {
    const [k, dir] = String(cat.sort || '').split(':');
    tview.sort = cols.some(c => c.key === k) ? { key:k, dir:dir || 'desc' } : { key:cols[1]?.key || cols[0]?.key, dir:'desc' };
  }
  const { key, dir } = tview.sort;
  const sorted = [...rows].sort((a, b) => {
    if (key === '_name') return dir === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
    const c = cols.find(x => x.key === key);
    const va = c ? cellValue(a, c).v : null, vb = c ? cellValue(b, c).v : null;
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return dir === 'asc' ? va - vb : vb - va;
  });
  const arrow = k => k === key ? (dir === 'asc' ? ' ▲' : ' ▼') : '';
  const aria = k => k === key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none';
  const head = `<tr><th aria-sort="${aria('_name')}"><button class="sortbtn" data-sort="_name">Player${arrow('_name')}</button></th>${cols.map(c =>
    `<th aria-sort="${aria(c.key)}" title="${esc(c.tip)}"><button class="sortbtn${c.key === key ? ' on' : ''}" data-sort="${esc(c.key)}">${esc(c.label)}${arrow(c.key)}</button></th>`).join('')}</tr>`;
  const body = sorted.map(r => `<tr><td class="pl">${playerLink(tview.league, r.id, esc(r.short))}<span class="pos">${esc(r.pos)}</span></td>${cols.map(c => `<td class="${c.key === key ? 'sorted' : ''}">${esc(cellValue(r, c).d)}</td>`).join('')}</tr>`).join('');
  const chips = cats.length > 1 ? `<div class="pchips">${cats.map(c => `<button class="chip" data-cat="${esc(c.name)}" aria-pressed="${c.name === cat.name}">${esc(CAT_LABEL[c.name] || c.displayName)}</button>`).join('')}</div>` : '';
  const derivedUsed = cols.filter(c => c.derived);
  return `<div class="box"><h3>Individual <span class="sub">tap a column to sort</span></h3>${chips}
    <div class="toolbar" style="margin:0 0 8px"><label class="small"><input type="checkbox" data-allcols ${tview.allCols ? 'checked' : ''}> Show every stat</label></div>
    <div class="tablewrap"><table class="ptable"><thead>${head}</thead><tbody>${body}</tbody></table></div>
    ${derivedUsed.length ? `<div class="note">${derivedUsed.map(c => `${esc(c.label)}: ${esc(c.derived.tip)}`).join(' · ')}. Calculated from season totals.</div>` : ''}</div>`;
}
function wireTeam(){
  const rookies = $('.rookie-leaders');
  if (rookies) rookies.ontoggle = () => { if (rookies.isConnected) tview.rookieLeadersOpen = rookies.open; };
  const app = $('#app');
  // Season results chart: hovering or focusing a bar names the game under the chart
  app.querySelectorAll('.results-chart').forEach(chart => {
    const tip = chart.querySelector('.rc-tip');
    chart.querySelectorAll('.rc-bar').forEach(bar => { bar.onmouseenter = bar.onfocus = () => { tip.textContent = bar.dataset.tip; }; });
    chart.querySelector('svg').onmouseleave = () => { tip.innerHTML = '&nbsp;'; };
  });
  app.querySelectorAll('[data-showall]').forEach(b => b.onclick = () => { tview.showAll = { ...(tview.showAll || {}), [b.dataset.showall]:!tview.showAll?.[b.dataset.showall] }; renderTeam(); });
  app.querySelectorAll('[data-sview]').forEach(b => b.onclick = () => { tview.sview = b.dataset.sview; store.set('standView', tview.sview); renderTeam(); });
  app.querySelectorAll('[data-season]').forEach(s => s.onchange = () => {
    const y = Number(s.value);
    if (tview.tab === 'standings') { tview.standSeason = y; tview.stand = null; }
    else if (tview.tab === 'schedule') { tview.season = y; tview.sched = null; }
    else { tview.statSeason = y; tview.sort = null; }
    showTeam(tview.league, tview.id, tview.tab);
  });
  app.querySelectorAll('[data-rmode]').forEach(b => b.onclick = () => {
    tview.rmode = b.dataset.rmode;
    if (tview.rmode === 'last10') loadLast10();
    renderTeam();
  });
  app.querySelectorAll('[data-stype]').forEach(b => b.onclick = () => { tview.stype = Number(b.dataset.stype); tview.sort = null; showTeam(tview.league, tview.id, 'stats'); });
  app.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { tview.cat = b.dataset.cat; tview.sort = null; renderTeam(); });
  app.querySelectorAll('[data-sort]').forEach(b => b.onclick = () => {
    const k = b.dataset.sort;
    if (tview.sort?.key === k) tview.sort.dir = tview.sort.dir === 'desc' ? 'asc' : 'desc';
    else tview.sort = { key:k, dir:k === '_name' || LOWER_BETTER.test(k) ? 'asc' : 'desc' };
    renderTeam();
  });
  app.querySelectorAll('[data-allcols]').forEach(c => c.onchange = () => { tview.allCols = c.checked; renderTeam(); });
}
// Team links inside game cards are spans (a link can't contain a link): handle them before the card's own link.
function openTeamFrom(e){
  const el = e.target.closest?.('[data-team]');
  if (!el) return false;
  e.preventDefault(); e.stopPropagation();
  location.hash = '#/t/' + el.dataset.team;
  return true;
}
document.addEventListener('click', openTeamFrom, true);
document.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') openTeamFrom(e); }, true);


/* ---------- NBA: ratings and league ranks ---------- */
const nbaRankCache = new Map(), nbaDailyScoreboards = new Map();
const RANKS_MS = 5*60e3;
function nbaTeamFromStats(st){
  const ix = statIndex(st.results?.stats?.categories);
  const g = (c, n) => ix[c]?.[n]?.value;
  return { gp:g('general', 'gamesPlayed'), pts:g('offensive', 'points'), fga:g('offensive', 'fieldGoalsAttempted'), fgm:g('offensive', 'fieldGoalsMade'),
    fta:g('offensive', 'freeThrowsAttempted'), tpm:g('offensive', 'threePointFieldGoalsMade'), tpa:g('offensive', 'threePointFieldGoalsAttempted'),
    oreb:g('offensive', 'offensiveRebounds'), tov:g('offensive', 'turnovers'), ast:g('offensive', 'assists'),
    reb:g('general', 'totalRebounds') ?? g('general', 'rebounds'), astTo:g('general', 'assistTurnoverRatio') };
}
// Possessions (estimate) = FGA + 0.44·FTA − offensive rebounds + turnovers
const possOf = t => t.fga + 0.44 * t.fta - t.oreb + t.tov;
function nbaMetrics(t){
  const poss = possOf(t);
  const o = 100 * t.pts / poss, d = t.pa != null ? 100 * t.pa / poss : NaN;
  return { ortg:o, drtg:d, net:o - d, pace:poss / t.gp, ts:100 * t.pts / (2 * (t.fga + 0.44 * t.fta)), efg:100 * (t.fgm + 0.5 * t.tpm) / t.fga,
    tp:100 * t.tpm / t.tpa, tpa:t.tpa / t.gp, ast:t.ast / t.gp, reb:t.reb / t.gp, tovp:100 * t.tov / poss, astTo:t.astTo ?? t.ast / t.tov };
}
function nbaLeague(season, teamId, teamStats){
  return cachedResponse(nbaRankCache, season, RANKS_MS, async () => {
    const stand = await getJSON(`https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=${season}`);
    const entries = (stand.children || []).flatMap(c => c.standings?.entries || []);
    const teams = {};
    await runPool(entries, 6, async e => {
      const id = String(e.team?.id);
      const stats = id === teamId ? teamStats : await getJSON(`${API}/basketball/nba/teams/${id}/statistics?seasontype=2&season=${season}`);
      const t = nbaTeamFromStats(stats);
      t.pa = e.stats?.find(x => x.name === 'pointsAgainst')?.value;
      if (t.gp && t.fga) teams[id] = { ...t, abbr:e.team?.abbreviation, m:nbaMetrics(t) };
    });
    if (Object.keys(teams).length < 20) throw new Error('league data incomplete');
    return teams;
  });
}
// Last 10 games for every team, from daily scoreboards. Scoreboards lack offensive rebounds and turnovers,
// so each game's possessions use that team's season averages for those two.
function eastCalendarDate(date){
  const { year, month, day } = etParts(date);
  return Date.UTC(Number(year), Number(month) - 1, Number(day));
}
async function nbaLast10(season, anchor, base, active){
  const games = {}, seen = new Set();
  let cursor = eastCalendarDate(anchor);
  const recent = eastCalendarDate(new Date()) - 24*H;
  for (let batch = 0; batch < 7 && active(); batch++) {
    const sbs = await Promise.all(Array.from({ length:7 }, (_, i) => {
      const day = cursor - i*24*H;
      const key = new Date(day).toISOString().slice(0, 10).replaceAll('-', '');
      const maxAge = day >= recent ? 60e3 : 24*H;
      return cachedResponse(nbaDailyScoreboards, key, maxAge, () =>
        getEvents(`${API}/basketball/nba/scoreboard?dates=${key}`)).catch(() => null);
    }));
    cursor -= 7*24*H;
    for (const sb of sbs) for (const e of sb?.events || []) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      const c = e.competitions?.[0];
      if (!c?.status?.type?.completed || (e.season?.type && e.season.type !== 2) || (e.season?.year && String(e.season.year) !== String(season)) || new Date(e.date) > anchor) continue;
      const cs = c.competitors || [];
      if (cs.length !== 2) continue;
      const stat = (x, n) => num((x.statistics || []).find(z => z.name === n)?.displayValue);
      const rows = cs.map(x => ({ id:String(x.team?.id), pts:num(scoreOf(x.score)), fga:stat(x, 'fieldGoalsAttempted'), fta:stat(x, 'freeThrowsAttempted') }));
      if (rows.some(r => r.pts == null || r.fga == null || r.fta == null)) continue;
      rows.forEach((r, i) => (games[r.id] ||= []).push({ date:new Date(e.date), pts:r.pts, pa:rows[1 - i].pts, fga:r.fga, fta:r.fta }));
    }
    if (Object.keys(base).every(id => (games[id] || []).length >= 10)) break;
  }
  const out = {};
  for (const [id, gs] of Object.entries(games)) {
    const b = base[id];
    if (!b) continue;
    const last = gs.sort((x, y) => y.date - x.date).slice(0, 10);
    if (last.length < 5) continue;
    const orebPg = b.oreb / b.gp, tovPg = b.tov / b.gp;
    let pts = 0, pa = 0, poss = 0, w = 0;
    for (const g of last) { pts += g.pts; pa += g.pa; poss += g.fga + 0.44 * g.fta - orebPg + tovPg; if (g.pts > g.pa) w++; }
    const o = 100 * pts / poss, d = 100 * pa / poss;
    out[id] = { n:last.length, w, m:{ ortg:o, drtg:d, net:o - d, pace:poss / last.length } };
  }
  return out;
}
async function loadLast10(){
  const team = tview;
  if (!team.nba) return;
  const season = team.statSeason;
  const anchor = season === team.statCurrent ? new Date() : (team.stats?.lastGame ? new Date(team.stats.lastGame.getTime() + 12*H) : new Date());
  const want = `${team.id}-${season}`, hash = location.hash;
  const active = () => tview === team && location.hash === hash;
  if (team.l10?.key === want && (team.l10.data || team.l10.loading)) return;
  team.l10 = { key:want, loading:true };
  try {
    const data = await nbaLast10(season, anchor, team.nba, active);
    team.l10 = { key:want, data };
  } catch { team.l10 = { key:want, error:true }; }
  if (active()) renderTeam();
}
const NBA_LOWER = new Set(['drtg', 'tovp']);
/* ---------- NHL: league table for team-stat ranks ---------- */
const nhlLeagueCache = new Map();
const NHL_LOWER = new Set(['gaa', 'sapg', 'pim']);
function nhlLeague(season, stype){
  const key = `${season}-${stype}`;
  return cachedResponse(nhlLeagueCache, key, RANKS_MS, async () => {
    // team ids from the standings (ESPN's /teams list doesn't allow web pages to read it)
    const stand = await getJSON(`https://site.api.espn.com/apis/v2/sports/hockey/nhl/standings?season=${season}`);
    const ids = [...new Set((stand.children || []).flatMap(c => [...(c.standings?.entries || []), ...(c.children || []).flatMap(d => d.standings?.entries || [])]).map(e => String(e.team?.id)).filter(Boolean))];
    const teams = {};
    await runPool(ids, 6, async id => {
      const d = await getJSON(`https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl/seasons/${season}/types/${stype}/teams/${id}/statistics`);
      const ix = {};
      for (const c of d.splits?.categories || []) for (const st of c.stats || []) (ix[c.name] ||= {})[st.name] = Number(st.value);
      const g = ix.general?.games, o = ix.offensive || {}, df = ix.defensive || {};
      if (!g) return;
      teams[id] = { gpg:o.goals / g, gaa:df.avgGoalsAgainst ?? df.goalsAgainst / g, diff:o.goals - df.goalsAgainst, spg:o.shotsTotal / g,
        sapg:df.shotsAgainst / g, sh:o.shootingPct, sv:df.savePct, pp:o.powerPlayPct, pk:df.penaltyKillPct, fo:o.faceoffPercent, pim:(ix.penalties?.penaltyMinutes ?? NaN) / g };
    });
    if (Object.keys(teams).length < 24) throw new Error('league data incomplete');
    return teams;
  });
}
function nhlRank(teams, id, k){
  const mine = teams?.[String(id)]?.[k];
  if (mine == null || !isFinite(mine)) return null;
  const vals = Object.values(teams).map(t => t[k]).filter(x => x != null && isFinite(x));
  const better = vals.filter(x => NHL_LOWER.has(k) ? x < mine : x > mine).length;
  return { rank:better + 1, of:vals.length, tied:vals.filter(x => x === mine).length > 1 };
}
function nbaRank(teams, id, k){
  const arr = Object.entries(teams || {}).filter(([, t]) => isFinite(t.m[k]));
  if (!arr.some(([tid]) => tid === String(id))) return null;
  arr.sort((a, b) => NBA_LOWER.has(k) ? a[1].m[k] - b[1].m[k] : b[1].m[k] - a[1].m[k]);
  return { rank:arr.findIndex(([tid]) => tid === String(id)) + 1, of:arr.length };
}
function rankTile(label, value, rk, tip=''){
  let badge = '';
  if (rk) {
    const cls = rk.rank <= 5 ? 'top' : rk.rank > rk.of - 5 ? 'bottom' : '';
    badge = `<div class="rk ${cls}" title="Rank among ${rk.of} teams">${ordinal(rk.rank)}</div>`;
  }
  return `<div class="tile ranked" title="${esc(tip)}"><div class="tv num">${esc(value ?? '–')}</div><div class="tl">${esc(label)}</div>${badge}</div>`;
}
function nbaOverall(){
  const id = String(tview.id);
  const season = esc(seasonLabel('nba', tview.statSeason));
  const f = (v, n=1) => v == null || !isFinite(v) ? '–' : v.toFixed(n);
  const sign = v => v == null || !isFinite(v) ? '–' : (v > 0 ? '+' : '') + v.toFixed(1);
  const league = tview.nba;
  let me = league?.[id]?.m;
  if (!me) { // playoffs, or league data unavailable: this team only, no ranks
    const t = nbaTeamFromStats(tview.stats || {});
    const pp = tview.stats?.pointsPerGame;
    t.pa = pp && t.gp ? pp.pa * t.gp : null;
    me = t.gp && t.fga ? nbaMetrics(t) : null;
  }
  if (tview.stype === 3 && !tview.stats?.pointsPerGame) me = null; // no playoff games played
  if (!me) return `<div class="box"><h3>Overall <span class="sub">${season} ${tview.stype === 3 ? 'playoffs' : 'regular season'}</span></h3><div class="empty">${tview.stype === 3 ? 'No playoff games this season.' : 'No team stats yet.'}</div></div>`;
  const rk = k => league ? nbaRank(league, id, k) : null;
  const canL10 = tview.stype === 2 && !!league;
  const l10 = tview.rmode === 'last10' && canL10 && tview.l10?.key === `${id}-${tview.statSeason}` ? tview.l10 : null;
  let ratings;
  if (l10 && !l10.data) ratings = `<div class="empty">${l10.error ? "Couldn't load the last 10 games. Switch back to Season and try again." : 'Loading every team’s last 10 games…'}</div>`;
  else {
    const src = l10 ? l10.data : null;
    const m = src ? src[id]?.m : me;
    const r = k => src ? nbaRank(src, id, k) : rk(k);
    ratings = m ? `<div class="tiles">
      ${rankTile('Offensive rating', f(m.ortg), r('ortg'), 'Points scored per 100 possessions')}
      ${rankTile('Defensive rating', f(m.drtg), r('drtg'), 'Points allowed per 100 possessions (lower is better)')}
      ${rankTile('Net rating', sign(m.net), r('net'), 'Offensive minus defensive rating')}
      ${rankTile('Pace', f(m.pace), r('pace'), 'Possessions per game (1st = fastest)')}
    </div>${src ? `<div class="note">Last ${src[id]?.n || 10} games (${src[id]?.w ?? '–'}–${(src[id]?.n || 0) - (src[id]?.w || 0)}). Ranked against every team's own last 10.</div>` : ''}`
      : `<div class="empty">Not enough recent games.</div>`;
  }
  const other = `<div class="tiles">
      ${rankTile('True shooting %', f(me.ts), rk('ts'))}
      ${rankTile('eFG%', f(me.efg), rk('efg'))}
      ${rankTile('3P%', f(me.tp), rk('tp'))}
      ${rankTile('3PA / game', f(me.tpa), rk('tpa'))}
      ${rankTile('Assists / game', f(me.ast), rk('ast'))}
      ${rankTile('Rebounds / game', f(me.reb), rk('reb'))}
      ${rankTile('Turnover %', f(me.tovp), rk('tovp'), 'Turnovers per 100 possessions (lower is better)')}
      ${rankTile('AST/TO', f(me.astTo, 2), rk('astTo'))}
    </div>`;
  const toggle = canL10 ? `<span class="pchips" style="margin:0">${[['season', 'Season'], ['last10', 'Last 10 games']].map(([v, l]) =>
    `<button class="chip" data-rmode="${v}" aria-pressed="${(tview.rmode || 'season') === v}">${l}</button>`).join('')}</span>` : '';
  return `<div class="box"><h3>Overall <span class="sub">${season} ${tview.stype === 3 ? 'playoffs' : 'regular season'}</span></h3>
    <div class="ratehead"><div class="grp-title" style="margin:0">Ratings</div>${toggle}</div>
    ${ratings}
    <div class="grp-title" style="margin-top:16px">Shooting and more</div>
    ${other}
    <div class="note">Ratings are points per 100 possessions, with possessions estimated from box-score totals (FGA + 0.44×FTA − offensive rebounds + turnovers).
    ${league ? `Corner number = rank among ${Object.keys(league).length} teams; 1st is best (lowest for defensive rating and turnover %, fastest for pace).` : tview.stype === 3 ? 'League ranks are shown for the regular season.' : tview.ranksLoading ? 'Loading league ranks…' : "League ranks couldn't be loaded."}
    ${l10?.data ? ' Last-10 possessions use each team’s season offensive-rebound and turnover averages, since daily scores don’t include them.' : ''}</div>
  </div>`;
}
