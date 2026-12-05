/* ---------- Standings ---------- */
const STAND_COLS = {
  nba:[['wins','W'],['losses','L'],['winPercent','PCT'],['_gb','GB'],['Home','HOME'],['Road','ROAD'],['vs. Conf.','CONF'],['Last Ten Games','L10'],['streak','STRK'],['differential','DIFF']],
  wnba:[['wins','W'],['losses','L'],['winPercent','PCT'],['_gb','GB'],['Home','HOME'],['Road','ROAD'],['vs. Conf.','CONF'],['Last Ten Games','L10'],['streak','STRK'],['differential','DIFF']],
  'college-football':[['vs. Conf.','CONF'],['overall','OVERALL'],['Home','HOME'],['Away','AWAY'],['pointsFor','PF'],['pointsAgainst','PA'],['streak','STRK']],
  nfl:[['wins','W'],['losses','L'],['ties','T'],['winPercent','PCT'],['Home','HOME'],['Road','AWAY'],['divisionRecord','DIV'],['vs. Conf.','CONF'],['pointsFor','PF'],['pointsAgainst','PA'],['differential','DIFF'],['streak','STRK']],
  mlb:[['wins','W'],['losses','L'],['winPercent','PCT'],['_gb','GB'],['Home','HOME'],['Road','AWAY'],['Last Ten Games','L10'],['streak','STRK'],['pointsFor','RS'],['pointsAgainst','RA'],['pointDifferential','DIFF']],
  'usa.1':[['gamesPlayed','GP'],['wins','W'],['losses','L'],['ties','D'],['points','PTS'],['pointsFor','GF'],['pointsAgainst','GA'],['pointDifferential','GD']],
  'usa.nwsl':[['gamesPlayed','GP'],['wins','W'],['losses','L'],['ties','D'],['points','PTS'],['pointsFor','GF'],['pointsAgainst','GA'],['pointDifferential','GD']],
  nhl:[['gamesPlayed','GP'],['wins','W'],['losses','L'],['otLosses','OTL'],['points','PTS'],['_ptspct','P%'],['regWins','RW'],['rotWins','ROW'],['pointsFor','GF'],['pointsAgainst','GA'],['pointDifferential','DIFF'],['Home','HOME'],['Road','AWAY'],['Last Ten Games','L10'],['streak','STRK']],
  pwhl:[['gamesPlayed','GP'],['wins','W'],['otWins','OTW'],['otLosses','OTL'],['losses','L'],['points','PTS'],['pointsFor','GF'],['pointsAgainst','GA'],['pointDifferential','DIFF'],['streak','STRK']],
};
// Playoff cut lines in the conference/league view: [after seed, label]
const PLAYOFF_LINES = { 'usa.1':[[7, 'Playoffs'], [9, 'Wild card']], 'usa.nwsl':[[8, 'Playoffs']], wnba:[], 'college-football':[], nba:[[6, 'Playoffs'], [10, 'Play-in']], nfl:[[7, 'Playoffs']], mlb:[[6, 'Playoffs']], nhl:[[2, 'Wild card']], pwhl:[[4, 'Playoffs']] };
// ESPN's clinch letters differ by league
const CLINCH_BY = {
  nba:{ x:'clinched playoffs', y:'clinched division', z:'clinched top seed in conference', '*':'clinched best record in league', pb:'clinched play-in', pi:'clinched play-in', e:'eliminated' },
  nfl:{ x:'clinched playoffs', y:'clinched wild card', z:'clinched division', '*':'clinched top seed and bye', e:'eliminated' },
  mlb:{ x:'clinched division', y:'clinched wild card', z:'clinched playoffs', w:'clinched wild card', '*':'clinched best record / home field', e:'eliminated' },
  nhl:{ x:'clinched playoffs', y:'clinched division', z:'clinched conference', p:"clinched Presidents' Trophy", '*':"clinched Presidents' Trophy", e:'eliminated' },
};
const clinchText = (m, league) => CLINCH_BY[league]?.[m] || '';
async function loadStandings(ctx, refresh){
  if (ctx.stand) return;
  // conferences without divisions (WNBA, college football): treat each conference as its own division
  const getS = async y => {
    const { value, stale } = await getStandings(ctx.league, y, refresh ? 0 : STANDINGS_MS);
    // PWHL seasons before conference play have a single table on the league itself.
    const groups = value.children.length || !value.standings?.entries?.length ? value.children : [value];
    const children = groups.map(c => !c.children?.length && c.standings?.entries?.length
      ? { ...c, children:[{ name:c.name, standings:c.standings }] } : c);
    return { ...value, children, stale };
  };
  const played = d => (d.children || []).flatMap(c => c.children || []).flatMap(dv => dv.standings?.entries || [])
    .some(e => (e.stats || []).some(x => (x.name === 'wins' || x.name === 'losses') && x.value > 0));
  let d = await getS(ctx.standSeason);
  let year = ctx.standSeason || d.season?.year;
  ctx.standNote = '';
  if (!ctx.standSeason && year && ctx.league !== 'pwhl') {
    // ask for the season explicitly (the default can mix seasons in the offseason)
    const cur = await getS(year).catch(() => null);
    if (cur && played(cur)) d = cur;
    else {
      const prev = await getS(year - 1).catch(() => null);
      if (prev && played(prev)) { ctx.standNote = `The ${seasonLabel(ctx.league, year)} season hasn't started, so this shows ${seasonLabel(ctx.league, year - 1)}.`; d = prev; year = year - 1; }
    }
  }
  ctx.standCurrent ||= ctx.standNote ? year + 1 : year;
  ctx.standSeason ||= year;
  ctx.stand = d;
  ctx.standDelayed = d.stale;
}
function standRows(entries){
  return entries.map(e => {
    const st = {};
    for (const x of e.stats || []) if (!(x.name in st)) st[x.name] = x; // first one wins (college splits repeat names)
    if (st.OTWins) st.otWins ??= st.OTWins;
    if (st.OTLosses) st.otLosses ??= st.OTLosses;
    // College standings can supply wins and losses only through the overall record.
    const rec = String(st.overall?.summary || st.overall?.displayValue || '').split('-').map(Number);
    const w = st.wins?.value ?? (rec.length >= 2 && Number.isFinite(rec[0]) ? rec[0] : 0);
    const l = st.losses?.value ?? (rec.length >= 2 && Number.isFinite(rec[1]) ? rec[1] : 0);
    const t = st.ties?.value ?? 0;
    const pct = st.winPercent?.value ?? (w + l + t ? (w + t / 2) / (w + l + t) : 0);
    const gp = st.gamesPlayed?.value ?? (w + l + t + (st.otWins?.value ?? 0) + (st.otLosses?.value ?? 0)), pts = st.points?.value ?? null;
    return { id:String(e.team?.id), abbr:e.team?.abbreviation, name:e.team?.displayName, short:e.team?.shortDisplayName || e.team?.name,
             logo:logoOf(e.team), w, l, t, pct, gp, pts, rw:st.regWins?.value ?? 0, row:st.rotWins?.value ?? 0,
             seed:st.playoffSeed?.value, clinch:st.clincher?.displayValue || '', st };
  });
}
// NHL: points, then fewer games played, then regulation wins, then regulation + OT wins (the league's first tiebreakers)
// MLS: points, then wins, goal difference, goals scored
const bySoccer = (a, b) => (b.pts ?? 0) - (a.pts ?? 0) || b.w - a.w || (b.st.pointDifferential?.value ?? 0) - (a.st.pointDifferential?.value ?? 0) || (b.st.pointsFor?.value ?? 0) - (a.st.pointsFor?.value ?? 0);
// NWSL: points, then goal difference, wins, goals scored
const byNwsl = (a, b) => (b.pts ?? 0) - (a.pts ?? 0) || (b.st.pointDifferential?.value ?? 0) - (a.st.pointDifferential?.value ?? 0) || b.w - a.w || (b.st.pointsFor?.value ?? 0) - (a.st.pointsFor?.value ?? 0);
// Preserve ESPN's order on ties that need shootout splits or head-to-head data.
const byPwhl = (a, b) => (b.pts ?? 0) - (a.pts ?? 0) || a.gp - b.gp || b.w - a.w;
const rankOrder = league => league === 'pwhl' ? byPwhl : league === 'usa.nwsl' ? byNwsl : isSoccer(league) ? bySoccer : byRecord;
const byRecord = (a, b) => (a.pts != null && b.pts != null ? b.pts - a.pts || a.gp - b.gp || b.rw - a.rw || b.row - a.row : 0)
  || b.pct - a.pct || b.w - a.w || a.l - b.l || (a.seed ?? 99) - (b.seed ?? 99);
function standTable(ctx, title, rows, opts={}){
  const L = ctx.league, cols = STAND_COLS[L];
  const lead = rows[0];
  const gb = r => { if (!lead) return ''; const v = ((lead.w - r.w) + (r.l - lead.l)) / 2; return v <= 0 ? '–' : (v % 1 ? v.toFixed(1) : String(v)); };
  const lines = opts.lines ? Object.fromEntries(PLAYOFF_LINES[L].map(([n, label]) => [n, label])) : {};
  const me = String(ctx.id);
  const body = rows.map((r, i) => {
    const cells = cols.map(([k]) => {
      if (k === '_gb') return gb(r);
      if (k === '_ptspct') return r.gp ? (r.pts / (2 * r.gp)).toFixed(3).replace(/^0/, '') : '';
      const x = r.st[k];
      if (!x) return '';
      if (k === 'winPercent') return (x.value ?? 0).toFixed(3).replace(/^0/, '');
      return String(x.displayValue ?? x.summary ?? x.value ?? '').replace(/, \d+ PTS$/, ''); // NHL record splits carry a ", 0 PTS" suffix
    });
    const cut = lines[i + 1] && i < rows.length - 1 ? ` cut` : '';
    const mark = r.clinch ? `<sup class="clinch" title="${esc(clinchText(r.clinch, L) || r.clinch)}">${esc(r.clinch)}</sup>` : '';
    return `<tr class="${r.id === me ? 'me' : ''}${cut}" ${cut ? `data-cut="${esc(lines[i + 1])}"` : ''}>
      <td class="pl"><div class="tcell">${opts.lines ? `<span class="seed">${i + 1}</span>` : ''}<a class="tlink" href="#/t/${L}/${esc(r.id)}">${img(r.logo, 'logo', r.abbr)}<span>${esc(r.short)}</span></a>${mark}</div></td>
      ${cells.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`;
  }).join('');
  return `<div class="box"><h3>${esc(title)}</h3><div class="tablewrap"><table class="stand"><thead><tr><th>Team</th>${cols.map(([, h]) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${body}</tbody></table></div>
    ${opts.note ? `<div class="note">${esc(opts.note)}</div>` : opts.lines ? `<div class="note">${PLAYOFF_LINES[L].map(([n, label]) => `Line after ${ordinal(n)}: ${label.toLowerCase()} cutoff`).join(' · ')}. Order follows ESPN's playoff seeding when available.</div>` : ''}</div>`;
}
// ctx: a team page (tview: its own row highlighted, its conference first) or a league page (no team).
function renderStandings(ctx = tview){
  const d = ctx.stand;
  const confs = (d?.children || []).filter(c => (c.children || []).length);
  if (!confs.length) return `<div class="empty">Standings aren't available for this season.</div>`;
  const me = String(ctx.id);
  const has = n => (n.children || []).some(dv => (dv.standings?.entries || []).some(e => String(e.team?.id) === me))
                || (n.standings?.entries || []).some(e => String(e.team?.id) === me);
  const myConf = confs.find(has) || confs[0];
  let view = ctx.sview || store.get('standView', 'division');
  if (ctx.league === 'college-football' || (view === 'conference' && (d?.children || []).every(c => (c.children || []).length === 1 && c.children[0].name === c.name))) view = view === 'league' && ctx.league !== 'college-football' ? 'league' : 'division';
  const confWord = ctx.league === 'mlb' ? 'League' : ctx.league === 'nhl' ? 'Wild card' : 'Conference';
  const noDivs = confs.every(c => (c.children || []).length === 1 && c.children[0].name === c.name);
  const views = ctx.league === 'college-football' ? [['division', 'Conference']]
    : noDivs && confs.length === 1 ? [] // one table for the whole league (NWSL): nothing to switch between
    : noDivs ? [['division', 'Conference'], ['league', 'Full league']] : [['division', 'Division'], ['conference', confWord], ['league', 'Full league']];
  if (!views.length) view = 'division';
  const keepOrder = ctx.league === 'college-football'; // ESPN lists college conferences in standings order
  let out = '';
  if (view === 'conference' && ctx.league === 'nhl') {
    // NHL playoff format: top 3 in each division, then the next two in the conference are the wild cards
    for (const c of [myConf, ...confs.filter(x => x !== myConf)]) {
      const divs = (c.children || []).map(dv => ({ name:dv.name, rows:standRows(dv.standings?.entries || []).sort(rankOrder(ctx.league)) }));
      const mineFirst = [...divs.filter(dv => dv.rows.some(r => r.id === me)), ...divs.filter(dv => !dv.rows.some(r => r.id === me))];
      for (const dv of mineFirst) out += standTable(ctx, `${c.name} · ${dv.name} top 3`, dv.rows.slice(0, 3));
      const wc = divs.flatMap(dv => dv.rows.slice(3)).sort(rankOrder(ctx.league));
      out += standTable(ctx, `${c.name} · wild card`, wc, { lines:true, note:'The top two make the playoffs as wild cards.' });
    }
  } else if (view === 'conference') {
    // my conference first, then the other
    for (const c of [myConf, ...confs.filter(x => x !== myConf)]) {
      const rows = standRows((c.children || []).flatMap(dv => dv.standings?.entries || []));
      const seeded = rows.every(r => r.seed != null) && new Set(rows.map(r => r.seed)).size === rows.length;
      rows.sort(seeded ? (a, b) => a.seed - b.seed : rankOrder(ctx.league));
      out += standTable(ctx, c.name, rows, { lines:true });
    }
  } else if (view === 'league') {
    const rows = standRows(confs.flatMap(c => (c.children || []).flatMap(dv => dv.standings?.entries || []))).sort(rankOrder(ctx.league));
    out += standTable(ctx, d.name || 'League', rows);
  } else {
    const divs = confs.flatMap(c => c.children || []);
    const mine = divs.find(has);
    // my division first, then the rest of my conference, then the other conference
    const order = [mine, ...(myConf.children || []).filter(x => x !== mine), ...confs.filter(c => c !== myConf).flatMap(c => c.children || [])].filter(Boolean);
    // In a league without divisions (MLS, NWSL), each of these tables is a whole conference or the whole league, so it gets the playoff cutoff lines
    for (const dv of order) { const rows = standRows(dv.standings?.entries || []); out += standTable(ctx, dv.name, keepOrder ? rows : rows.sort(rankOrder(ctx.league)), { lines:noDivs && !keepOrder }); }
  }
  const marks = new Set(confs.flatMap(c => (c.children || []).flatMap(dv => dv.standings?.entries || []))
    .map(e => (e.stats || []).find(x => x.name === 'clincher')?.displayValue).filter(Boolean));
  return `<div class="toolbar">${seasonSelect(ctx.standCurrent, ctx.standSeason, ctx.league)}
      <span class="pchips" style="margin:0">${views.map(([v, l]) => `<button class="chip" data-sview="${v}" aria-pressed="${view === v}">${l}</button>`).join('')}</span></div>
    ${ctx.standNote ? `<div class="note" style="margin:0 0 12px">${esc(ctx.standNote)}</div>` : ''}
    <div class="panel">${out}</div>
    ${marks.size ? `<div class="note">${[...marks].map(m => `<b>${esc(m)}</b> ${esc(clinchText(m, ctx.league))}`).join(' · ')}</div>` : ''}`;
}
