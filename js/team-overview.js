/* ---------- Local team overview and standings races ---------- */
const pointsLeague = league => leagueOf(league).standing === 'points';
const regularRaceGame = (league, event) => {
  const slug = event.season?.slug || event.seasonType?.slug;
  if (slug) return /^regular(?:-season)?$/i.test(slug);
  const type = Number(event.seasonType?.type ?? event.season?.type);
  return type === 2 || !!leagueOf(league).typeOneIsRegular && type === 1;
};
const raceBoardSeason = (league, board) => board?.value.events.find(e => regularRaceGame(league, e))?.season?.year
  || (Number(board?.value.season?.type) === 2 ? board.value.season.year : null);

function raceTables(league, data, id){
  // Some leagues return a division layer and others put the entries directly on each group.
  const seed = r => r.seed > 0 ? r.seed : Infinity;
  const order = pointsLeague(league) ? rankOrder(league) : (a, b) =>
    b.pct - a.pct || b.w - a.w || a.l - b.l || seed(a) - seed(b) || 0;
  const groups = (data?.children || []).map(group => ({
    group, divisions:(group.children?.length ? group.children : [group]).map(node => ({
      name:shortGroup(node.name), rows:standRows(node.standings?.entries || []).filter(r => r.id !== 'undefined'),
    })),
  }));
  const mine = row => row.id === String(id);
  const group = groups.find(c => c.divisions.some(d => d.rows.some(mine)));
  const division = group?.divisions.find(d => d.rows.some(mine));
  if (!division || !division.rows.find(mine).gp) return [];
  const P = leagueOf(league).playoffs;
  if (!P) return [{ key:'division', name:division.name || 'Conference', rows:division.rows, cuts:[] }]; // college: ESPN's order, no format
  for (const c of groups) for (const d of c.divisions) d.rows.sort(order);

  const rows = group.divisions.flatMap(d => d.rows);
  const seeded = list => list.every(r => Number.isInteger(r.seed) && r.seed > 0 && r.seed <= list.length)
    && new Set(list.map(r => r.seed)).size === list.length;
  const playoffOrder = list => list.sort(seeded(list) ? (a, b) => a.seed - b.seed : order);
  const confName = shortGroup(group.group.name);
  const cuts = (P.cuts || []).map(([n, label]) => [n, label]); // the race's wording (the standings page has its own short labels)
  const table = { key:'division', name:division.name || 'Standings', rows:division.rows, cuts:P.divisionCut ? [P.divisionCut] : [] };
  // Division spots, then wild cards from the rest of the conference (NHL, MLB)
  if (P.wildCard) {
    const n = P.divisionCut[0], wildCards = group.divisions.flatMap(d => d.rows.slice(n)).sort(order);
    return [table, { key:'wild-card', name:`${confName} Wild Card`, rows:wildCards, cuts:[[P.wildCard.spots, P.wildCard.label]] }];
  }
  // A conference seeded for the playoffs (NFL: division winners first without ESPN's seeds; NBA)
  if (P.scope === 'conference') {
    const seeds = P.seeding === 'divisionWinners' && !seeded(rows)
      ? [...group.divisions.map(d => d.rows[0]).filter(Boolean).sort(order), ...group.divisions.flatMap(d => d.rows.slice(1)).sort(order)]
      : playoffOrder(rows);
    return [table, { key:'playoffs', name:`${confName} playoff race`, rows:seeds, cuts }];
  }
  // The whole league (WNBA)
  if (P.scope === 'league') return [{ key:'playoffs', name:`${LEAGUE_LABEL[league] || league.toUpperCase()} playoff race`,
    rows:playoffOrder(groups.flatMap(c => c.divisions.flatMap(d => d.rows))), cuts }];
  // The division (or conference, where there are no divisions) is the playoff table (PWHL, MLS, NWSL)
  return [{ ...table, name:P.tableName === 'group' ? group.group.name : table.name, cuts }];
}

function raceGap(league, mine, rival){
  if (pointsLeague(league)) return mine.pts == null || rival.pts == null ? null : Math.abs(rival.pts - mine.pts);
  if (leagueOf(league).gap === 'conference') {
    const conference = row => (row.st.vsConf || row.st.conference)?.summary?.match(/^(\d+)-(\d+)/);
    const a = conference(mine), b = conference(rival);
    if (a && b) return Math.abs((+a[1] - +a[2] - +b[1] + +b[2]) / 2);
  }
  return Math.abs((rival.w - mine.w + mine.l - rival.l) / 2);
}
function raceTableExcerpt(league, key, name, rows, mine, rival){
  const first = Math.min(mine, rival), last = Math.max(mine, rival);
  return { key, name, rows:rows.slice(first, last + 1).map((row, offset) => {
    const i = first + offset;
    return { rank:i + 1, name:watchTeamName(row), role:i === mine ? 'local' : i === rival ? 'rival' : '',
      value:pointsLeague(league) ? row.pts ?? '—' : overviewRecord(league, row) };
  }) };
}
function combineRaceTables(a, b){
  if (a.key !== b.key) return [a, b];
  const rows = new Map(a.rows.map(row => [row.rank, row]));
  for (const row of b.rows) if (!rows.has(row.rank) || row.role) rows.set(row.rank, row);
  return [{ ...a, rows:[...rows.values()].sort((x, y) => x.rank - y.rank) }];
}
function teamRace(league, data, teamId){
  const tables = raceTables(league, data, teamId);
  const positions = [], rivals = new Map();
  for (const { key, name, rows, cuts } of tables) {
    const i = rows.findIndex(r => r.id === String(teamId)), mine = rows[i];
    if (!mine) continue;
    const slot = cuts.find(([cut]) => i < cut && cut < rows.length)?.[1] || '';
    const nextCut = cuts.filter(([cut]) => cut <= i && cut < rows.length).at(-1);
    const units = pointsLeague(league) ? 'point' : 'game';
    const fmtGap = gap => `${gap} ${units}${gap === 1 ? '' : 's'}`;
    const behind = nextCut ? raceGap(league, mine, rows[nextCut[0] - 1]) : null;
    const target = behind == null ? '' : `${behind ? fmtGap(behind) + ' back of' : 'Tied at'} the ${nextCut[1].toLowerCase()} cutoff`;
    positions.push({ key, name, rank:i + 1, slot, target, mine });
    rows.forEach((r, j) => {
      if (j === i || !r.gp || /^e$/i.test(r.clinch)) return;
      // A race for the cutoff can matter even when the next team in the table isn't playing tonight.
      const cut = cuts.find(([n]) => n < rows.length && (i < n) !== (j < n));
      const gap = raceGap(league, mine, r);
      const limit = leagueOf(league).rivalGap;
      if (gap == null || gap > limit || Math.abs(i - j) > (cut ? 3 : 2)) return;
      const priority = (cut ? 10 : 0) + (key === 'division' ? 0 : 2) + (3 - Math.abs(i - j)) / 2 - gap / limit;
      if (!rivals.has(r.id) || rivals.get(r.id).priority < priority) {
        rivals.set(r.id, { table:raceTableExcerpt(league, key, name, rows, i, j), priority });
      }
    });
  }
  return { positions, rivals, teamId:String(teamId) };
}

const TEAM_RACE_MEMORY_MS = 48*H;
function teamRaceMemory(team, season, positions, at){
  const key = `teamRace:${team.league}:${team.id}`;
  const saved = store.get(key, null);
  const memory = saved?.season === season ? saved : { season, at:0, positions:{}, moves:{}, picks:{} };
  const now = Date.now();
  for (const [id, pick] of Object.entries(memory.picks)) if (Math.abs(now - pick.date) > TEAM_RACE_MEMORY_MS) delete memory.picks[id];
  for (const [id, move] of Object.entries(memory.moves)) if (now - move.at > TEAM_RACE_MEMORY_MS) delete memory.moves[id];
  if (at > memory.at && positions.length) {
    const next = {};
    for (const p of positions) {
      const previous = memory.positions[p.key];
      if (previous && at - memory.at <= TEAM_RACE_MEMORY_MS && p.rank < previous.rank) {
        memory.moves[p.key] = { from:previous.rank, to:p.rank, slot:p.slot !== previous.slot ? p.slot : '', at };
      } else if (previous && p.rank > previous.rank) delete memory.moves[p.key];
      next[p.key] = { rank:p.rank, slot:p.slot };
    }
    memory.at = at;
    memory.positions = next;
  }
  return { key, memory };
}

function rememberMatchupSeries(league, id, series){
  if (!Array.isArray(series)) return;
  const events = series.filter(s => ['season', 'head-to-head'].includes(s.type)).flatMap(s => s.events || []);
  if (!events.length) return;
  const key = gameKey(league, id);
  recentMatchupSeries.delete(key);
  recentMatchupSeries.set(key, events);
  if (recentMatchupSeries.size > 32) recentMatchupSeries.delete(recentMatchupSeries.keys().next().value);
}

const watchTeamName = s => s.short || s.name || s.abbr || 'The opponent';
function watchTeamPhrase(league, side){
  const name = watchTeamName(side);
  return !leagueOf(league).article || name === side.abbr || /^the\b/i.test(name) ? name : 'the ' + name;
}
function matchupUpsetReason(g, cheerId, rivalId, rivalName){
  const since = +g.date - 730*24*H, before = Math.min(+g.date, Date.now()), winners = new Map();
  const add = (e, c, status) => {
    const id = String(e.id), time = Date.parse(e.date);
    if (!e.id || id === String(g.id) || !Number.isFinite(time) || time < since || time >= before
      || status?.state !== 'post' || !status.completed || /cancel|postpon|abandon|suspend/i.test(status.name || '')
      || /preseason|exhibition/i.test(e.season?.slug || e.seasonType?.name || '') || (!leagueOf(g.league).typeOneIsRegular && Number(e.season?.type ?? e.seasonType?.type) === 1)) return;
    const sides = c?.competitors || [];
    const root = sides.find(s => String(s.team?.id) === cheerId);
    const against = sides.find(s => String(s.team?.id) === rivalId);
    if (!root || !against) return;
    const final = confirmedFinals.get(gameKey(g.league, id))?.result;
    const score = s => num(scoreOf((final?.[s.homeAway] || s).score));
    const won = s => (final?.[s.homeAway] || s).winner;
    const a = score(root), b = score(against);
    if (a == null || b == null) return;
    winners.set(id, { time, rivalWon:won(against) === true || !won(root) && b > a });
  };
  for (const e of recentMatchupSeries.get(gameKey(g.league, g.id)) || []) add(e, e, e.statusType);
  for (const [key, row] of confirmedFinals) {
    if (key.startsWith(g.league + ':') && row.event) add(row.event, row.event.competitions?.[0], row.result?.status);
  }
  const base = `${API}/${SPORT[g.league]}/${g.league}/teams/`;
  for (const id of [cheerId, rivalId]) for (const [url, entry] of teamSchedules) {
    if (!url.startsWith(`${base}${id}/schedule`)) continue;
    for (const e of entry.value?.events || []) {
      const c = e.competitions?.[0];
      add(e, c, (c?.status || e.status)?.type);
    }
  }
  const recent = [...winners.values()].sort((a, b) => b.time - a.time).slice(0, 3);
  return recent.length === 3 && recent.every(x => x.rivalWon) ? `${rivalName} won the three most recent meetings in the available results.` : '';
}

function upsetRecord(league, competitor, row){
  const L = leagueOf(league);
  // Overtime wins in the record (PWHL: W-OTW-OTL-L) don't fit the W-L-x pattern: points per game from the standings
  if (L.otWins) return row?.gp && row.pts != null
    ? { games:row.gp, rate:row.pts / row.gp / L.winPoints, pointsPerGame:row.pts / row.gp } : null;
  const records = competitor?.records || competitor?.record;
  const totals = Array.isArray(records) ? records.find(r => r.type === 'total' || r.name?.toLowerCase() === 'overall') : null;
  // Soccer's scoreboard and standings can present the draw and loss columns in different orders.
  const match = !L.draws && String(totals?.summary || totals?.displayValue || '').trim().match(/^(\d+)-(\d+)(?:-(\d+))?$/);
  if (!match && !row) return null;
  const wins = match ? Number(match[1]) : row.w, losses = match ? Number(match[2]) : row.l;
  const extra = match ? Number(match[3] || 0) : L.otPoint ? Number(row.st.otLosses?.value || 0) : row.t;
  const games = match ? wins + losses + extra : row.gp;
  if (!games) return null;
  const maxPoints = L.winPoints || 0;
  const points = maxPoints ? (!match && row.pts != null ? row.pts : wins * maxPoints + extra) : null;
  return { games, rate:points == null ? (wins + extra / 2) / games : points / games / maxPoints,
    pointsPerGame:points == null ? null : points / games,
    record:`${wins}–${losses}${extra || maxPoints ? '–' + extra : ''}` };
}

function pregameUpsetReason(league, winner, rival, winnerComp, rivalComp, rows){
  const a = watchTeamName(winner), b = watchTeamName(rival);
  const rank = c => Number(c?.curatedRank?.current);
  const r1 = rank(winnerComp), r2 = rank(rivalComp);
  if (leagueOf(league).rankings && r2 >= 1 && r2 <= 25) {
    if (r1 === 99 && r2 <= 15) return `Unranked ${a} faced No. ${r2} ${b}.`;
    if (r1 <= 25 && r1 - r2 >= 10) return `No. ${r1} ${a} faced No. ${r2} ${b}.`;
  }
  const rowA = rows?.get(String(winner.id)), rowB = rows?.get(String(rival.id));
  const recA = upsetRecord(league, winnerComp, rowA), recB = upsetRecord(league, rivalComp, rowB);
  const minGames = leagueOf(league).upsetMinGames;
  if (recA && recB && Math.min(recA.games, recB.games) >= minGames && Math.round((recB.rate - recA.rate)*1000) >= 200) {
    if (recB.pointsPerGame != null) return `Pregame points per game · ${b} ${recB.pointsPerGame.toFixed(2)}, ${a} ${recA.pointsPerGame.toFixed(2)}.`;
    return `Pregame records · ${b} ${recB.record}, ${a} ${recA.record}.`;
  }
  const streak = (row, side) => Number(String(row?.st.streak?.displayValue || '').match(side)?.[1]);
  const wins = streak(rowB, /^W(\d+)$/i), losses = streak(rowA, /^L(\d+)$/i);
  if (wins >= 4 && losses >= 3) return `${b} had won ${wins} straight. ${a} had lost ${losses} straight.`;
  const lastTen = row => {
    const record = row?.st['Last Ten Games'];
    const m = String(record?.summary || record?.displayValue || '').match(/^(\d+)-(\d+)(?:-(\d+))?(?:, \d+ PTS)?$/);
    return m && Number(m[1]) + Number(m[2]) + Number(m[3] || 0) === 10 ? m : null;
  };
  const lastA = lastTen(rowA), lastB = lastTen(rowB);
  if (lastA && lastB && +lastB[1] >= 8 && +lastA[2] >= 7) return `${b} had won ${lastB[1]} of its last 10. ${a} had lost ${lastA[2]} of its last 10.`;
  return '';
}

function rememberRacePick(memory, id, pick){
  if (JSON.stringify(memory.picks[id]) !== JSON.stringify(pick)) memory.picks[id] = pick;
}
function raceWatchPick(g, comp, status, race, memory, standings, rows, canSave){
  const h = String(g.home.id), a = String(g.away.id), home = race.rivals.get(h), away = race.rivals.get(a);
  const old = memory.picks[g.id];
  const picked = (g.state === 'post' || !standings) && old && (old.both || old.target === h || old.target === a) ? old : null;
  if (!home && !away && !picked) return null;
  // Two rivals: root against the one whose win would leave the local team in a worse spot, where the league's tiebreakers say
  const needed = new Set();
  const settled = home && away && !picked ? tiebreakPick(race, g, standings?.value, needed) : null;
  const waiting = !settled && [...needed].some(id => !tiebreakResults(g.league, g.season, id));
  if (picked?.both || home && away && !picked && !settled) {
    const tables = picked ? picked.tables : combineRaceTables(home.table, away.table);
    const priority = picked ? picked.priority : Math.max(home.priority, away.priority);
    if (!picked && canSave && !waiting && g.state !== 'post') rememberRacePick(memory, g.id, { both:true, tables, priority, date:+g.date });
    return { g, tables, reason:picked?.reason, saved:!!picked, priority, both:true };
  }
  const target = picked?.target || settled?.target || (home ? h : a);
  const why = picked ? picked.why : settled?.why;
  const rival = target === h ? g.home : g.away, cheer = target === h ? g.away : g.home;
  const odds = comp?.odds?.[0];
  const [againstOdds, forOdds] = target === h ? [odds?.homeTeamOdds, odds?.awayTeamOdds] : [odds?.awayTeamOdds, odds?.homeTeamOdds];
  const pregame = g.state === 'pre' && !standings?.stale && g.staleAt == null && g.fetchedAt <= +g.date;
  const prior = old?.target === target ? old : null;
  const openingUnderdog = prior?.underdog || forOdds?.favoriteAtOpen === false && againstOdds?.favoriteAtOpen === true
    || pregame && forOdds?.underdog === true;
  const compFor = id => (comp?.competitors || []).find(c => String(c.team?.id) === String(id));
  const evidence = (pregame && comp ? pregameUpsetReason(g.league, cheer, rival, compFor(cheer.id), compFor(rival.id),
    standings?.at <= +g.date ? rows : null) : '') || prior?.upsetReason;
  const upsetReason = openingUnderdog ? `Pregame odds favored ${watchTeamName(rival)}.` : evidence
    || (comp && canSave || g.state === 'post' ? matchupUpsetReason(g, String(cheer.id), String(rival.id), watchTeamName(rival)) : '');
  const context = target === h ? home : away;
  const tables = picked ? picked.tables : settled ? combineRaceTables(home.table, away.table) : [context.table];
  const priority = picked ? picked.priority : settled ? Math.max(home.priority, away.priority) : context.priority;
  if (g.state !== 'post' && canSave) {
    rememberRacePick(memory, g.id, { target, tables, priority, underdog:!!openingUnderdog, upsetReason, date:+g.date, ...(why && { why }) });
  }
  const confirmed = g.state === 'post' && (confirmedFinals.has(gameKey(g.league, g.id)) || status?.state === 'post' && status.completed === true);
  const mine = num(rival.score), theirs = num(cheer.score);
  let outcome = '', helpful = false;
  if (confirmed && mine != null && theirs != null) {
    if (cheer.winner || !rival.winner && theirs > mine) {
      const ot = /\b(?:OT|SO)\b/i.test(g.detail || '') || /\/(?:OT|SO)$/i.test(g.detail || '');
      helpful = true;
      outcome = (upsetReason ? 'Helpful upset' : 'Helpful final') + (leagueOf(g.league).otPoint && ot ? ' · rival still earns an overtime point' : '');
    } else if (!rival.winner && mine === theirs) outcome = leagueOf(g.league).draws ? 'Rival drops points in a draw' : 'Rival ties';
    else outcome = 'Rival wins';
  }
  return { g, cheer, rival, tables, why, reason:picked?.reason, saved:!!picked, priority, outcome, helpful, upsetReason:helpful ? upsetReason : '' };
}
function watchRaceRows(standings){
  return new Map(standingsLeaves(standings.value).flatMap(group => standRows(group.standings.entries)).map(r => [r.id, r]));
}

function raceWatchGames(team, board, season, race, memory, standings){
  const normTeam = pseudoTeam(team.info, team.league), now = new Date(), time = +now;
  const games = [];
  if (!race.positions.length || /^e$/i.test(race.positions[0].mine.clinch)) return games;
  const standingsFresh = !standings.stale;
  const rows = standingsFresh ? watchRaceRows(standings) : null;
  const events = new Map((board?.value.events || []).map(e => [String(e.id), { e, board }]));
  for (const id of Object.keys(memory.picks)) {
    const final = confirmedFinals.get(gameKey(team.league, id))?.event;
    if (final && !events.has(id)) events.set(id, { e:final, board:null });
  }
  for (const { e, board:snapshot } of events.values()) {
    const comp = e.competitions?.[0], status = (comp?.status || e.status)?.type;
    if ((snapshot && !regularRaceGame(team.league, e)) || Number(e.season?.year ?? snapshot?.value.season?.year) !== season
      || /cancel|postpon|abandon|suspend/i.test(status?.name || '')) continue;
    const ids = (comp?.competitors || []).map(c => String(c.team?.id));
    if (ids.includes(team.id) || !ids.some(id => race.rivals.has(id)) && !memory.picks[e.id]) continue;
    const g = applyFinal(snapshot ? observeGame(e, normTeam, snapshot) : norm(e, normTeam));
    if (!e.id || !g.home.id || !g.away.id || !Number.isFinite(+g.date)) continue;
    if (g.state === 'post' ? time - g.date > 30*H || +g.date > time : g.state === 'pre' ? g.date - time > 7*24*H || time - g.date > 6*H : false) continue;
    const pick = raceWatchPick(g, comp, status, race, memory, standings, rows, standingsFresh && snapshot && !snapshot.stale);
    if (pick) games.push(pick);
  }
  return games;
}
function topRaceWatchGames(games, now = new Date()){
  const limit = 3;
  const visible = games.length > limit ? games.filter(({ g }) => g.state !== 'post' || sameDay(g.date, now)) : [...games];
  const bucket = ({ g }) => g.state === 'in' ? 0 : sameDay(g.date, now) ? 1 : g.state === 'post' ? 3 : 2;
  return visible.sort((a, b) => bucket(a) - bucket(b) || b.priority - a.priority || a.g.date - b.g.date).slice(0, limit);
}

const fanRaces = new WeakMap(), noFanRace = { positions:[], rivals:new Map() };
function fanRace(team, standings){
  if (!standings || standings.stale) return noFanRace;
  let races = fanRaces.get(standings.value);
  if (!races) { races = new Map(); fanRaces.set(standings.value, races); }
  const key = gameKey(team.league, team.id);
  if (!races.has(key)) races.set(key, teamRace(team.league, standings.value, team.id));
  return races.get(key);
}
function fanRaceTeams(g){
  if (!localBias || !g.season || !g.home?.id || !g.away?.id || !Number.isFinite(+g.date)) return [];
  if (/cancel|postpon|abandon|suspend/i.test(g.detail || '')) return [];
  if (g.postseason || (!leagueOf(g.league).typeOneIsRegular && g.seasonType != null && Number(g.seasonType) !== 2)) return [];
  if (g.state === 'post' && (Date.now() - g.date > 30*H || g.date > Date.now())) return [];
  if (g.state === 'pre' && (g.date - Date.now() > 7*24*H || Date.now() - g.date > 6*H)) return [];
  const teams = fanView().teams.filter(t => t.league === g.league);
  return teams.some(t => [String(g.home.id), String(g.away.id)].includes(t.id)) ? [] : teams;
}
function fanRacePicks(g, teams, standings, comp, status){
  return teams.flatMap(team => {
    const fresh = standings && !standings.stale && g.staleAt == null;
    const race = fanRace(team, standings);
    const { key, memory } = teamRaceMemory(team, Number(g.season), [], 0);
    const old = memory.picks[g.id];
    if (!race.positions.length && !old || /^e$/i.test(race.positions[0]?.mine.clinch) && !(g.state === 'post' && old)) return [];
    const rows = fresh && comp && g.state === 'pre' ? watchRaceRows(standings) : null;
    const pick = raceWatchPick(g, comp, status, race, memory, fresh ? standings : null, rows, fresh);
    if (!pick) return [];
    if (memory.picks[g.id] !== old) store.set(key, memory);
    return [{ ...pick, team }];
  });
}
function rootingSide(picks){
  const side = picks?.[0]?.cheer;
  return side && picks.every(p => String(p.cheer?.id) === String(side.id)) ? side : null;
}
function homeRootingPill(g){
  const teams = fanRaceTeams(g);
  if (!teams.length) return '';
  const picks = fanRacePicks(g, teams, cardStandings.get(cardStandingsKey(g))?.snapshot);
  if (!picks.length) return '';
  const side = rootingSide(picks);
  const advice = !side ? 'No clear rooting pick' : g.state === 'post'
    ? (picks[0].outcome || 'Standings race') : `Root for ${watchTeamPhrase(g.league, side)}`;
  const good = side && (g.state !== 'post' || picks[0].helpful);
  return `<span class="fan-pick${good ? ' good' : ''}">${esc(advice)} · ${esc(picks.map(p => p.team.label).join(' / '))} race</span>`;
}
// The Home cards' two-rival games: true once a schedule that could settle one has loaded
async function loadCardTiebreaks(games){
  const loads = games.flatMap(g => {
    const standings = cardStandings.get(cardStandingsKey(g))?.snapshot;
    return standings && !standings.stale ? fanRaceTeams(g).map(team => loadTiebreaks(fanRace(team, standings), [g], standings.value)) : [];
  });
  return (await Promise.all(loads)).some(Boolean);
}
function loadGameRooting(game, ctx){
  const { league, id } = game, { comp, s, home, away, state, st, playoff } = ctx;
  const g = { id, league, home:side(home), away:side(away), state, detail:st.shortDetail || st.detail,
    date:new Date(comp.date), season:s.header.season?.year, seasonType:s.header.season?.type, postseason:!!playoff,
    fetchedAt:+game.fetchedAt };
  const teams = fanRaceTeams(g), region = fanRegionId();
  const status = comp.status?.type;
  if (!teams.length || /cancel|postpon|abandon|suspend/i.test(status?.name || '')) {
    game.fanRaceKey = null;
    if (game.rooting) { game.rooting = null; renderGame(game); }
    return;
  }
  const key = [region, g.season, state, ...(state === 'post' ? [g.detail, g.home.score, g.away.score] : [])].join('|');
  const display = (standings, settled) => {
    if (!isCurrentGame(game) || !localBias || region !== fanRegionId() || game.fanRaceKey !== key) return;
    if (!settled && game.rooting?.key === key && game.rooting.snapshot?.value === standings?.value &&
      game.rooting.snapshot?.stale === standings?.stale) return;
    const items = fanRacePicks(g, teams, standings, comp, status);
    game.rooting = { region, items, key, snapshot:standings };
    renderGame(game);
  };
  game.fanRaceKey = key;
  if (game.rooting?.key !== key) display(game.rooting?.snapshot);
  getStandings(league, g.season).then(async standings => {
    display(standings);
    if (standings.stale) return;
    const loaded = await Promise.all(teams.map(team => loadTiebreaks(fanRace(team, standings), [g], standings.value)));
    if (loaded.some(Boolean)) display(standings, true);
  }).catch(() => display(null));
}
function renderGameRooting(g){
  const picks = g.rooting;
  if (!picks?.length) return '';
  const side = rootingSide(picks), final = g.state === 'post';
  const advice = !side ? 'No clear rooting pick' : final
    ? (picks[0].outcome || 'Result pending confirmation') : `Root for ${watchTeamPhrase(g.league, side)}`;
  return `<section class="box fan-rooting" aria-labelledby="fan-rooting-heading">
    <h2 id="fan-rooting-heading" class="${side && (!final || picks[0].helpful) ? 'race-good' : ''}">${esc(advice)}</h2>
    ${picks.map(pick => {
      const { team, rival, both, tables, saved, upsetReason, why } = pick;
      const name = watchTeamPhrase(g.league, { short:team.label });
      const against = rival && watchTeamPhrase(g.league, rival);
      const reason = both ? `Both sides are close to ${name} in the standings.`
        : final ? `Standings race between ${name} and ${against}.`
          : why || `A loss by ${against} helps ${name} in the standings.`;
      return `<div class="fan-rooting-case"><div>${esc(reason)}</div>
        ${final && !saved ? '<div class="small">Based on current standings</div>' : ''}
        ${tables.map(table => renderRaceTable(g.league, table, saved)).join('')}
        ${upsetReason ? `<div class="small">${esc(upsetReason)}</div>` : ''}</div>`;
    }).join('')}
  </section>`;
}
const teamPlayerStats = new Map();
function getTeamPlayers(base, query, maxAge){
  const url = `${base}/athletes/statistics${query}`;
  return cachedResponse(teamPlayerStats, url, maxAge ? STANDINGS_MS : 0, () => getJSON(url));
}
const playerGroups = data => Object.fromEntries((data?.results || []).map(c => [c.name, playerRows(c)]));
function overviewLeaders(league, groups){
  if (leagueOf(league).overview !== 'players') return [];
  return sportOrDefaults(league).overviewLeaders.flatMap(([group, stat, label]) => {
    const best = (groups[group] || []).reduce((a, b) => Number(b.vals[stat]?.value) > Number(a?.vals[stat]?.value ?? 0) ? b : a, null);
    return best?.name ? [{ label, detail:best.name, value:best.vals[stat].displayValue ?? best.vals[stat].value, id:best.id, group, stat }] : [];
  });
}
/* League ranks for the overview's leader tiles, from each player's season statistics (rankDisplayValue per stat, the
   same source as the game page's season leaders). Keyed "category.stat", plus "stat" for the first category that has it. */
const leaderRankCache = new Map();
function playerSeasonRanks(league, season, aid, refresh){
  return cachedResponse(leaderRankCache, `${league}:${season}:${aid}`, refresh ? 0 : STANDINGS_MS, async () => {
    const d = await getJSON(`${pxCore({ league })}/seasons/${season}/types/2/athletes/${aid}/statistics`);
    const ranks = {};
    for (const c of d.splits?.categories || []) for (const st of c.stats || []) {
      if (!st.rankDisplayValue) continue;
      ranks[`${c.name}.${st.name}`] = st.rankDisplayValue;
      if (!(st.name in ranks)) ranks[st.name] = st.rankDisplayValue;
    }
    return ranks;
  });
}
const leagueRankText = (league, rank) => rank ? `${rank.replace(/^Tied-/, 'T-')} in ${leagueLabel(league)}` : '';
async function loadLeaderRanks(o, refresh){
  const year = o.leaderYear;
  if (!year || leagueOf(o.league).overview !== 'players') return;
  const ids = [...new Set((o.leaders || []).map(l => l.id).filter(Boolean))];
  const ranks = {};
  await runPool(ids, 3, async aid => { ranks[aid] = await playerSeasonRanks(o.league, year, aid, refresh).catch(() => null); });
  o.leaderRanks = ranks;
}

/* Injury report: who's out, from the team roster (names, positions) and ESPN's injury entries (status, injury, expected
   return, latest note). ESPN lists these for the pro leagues, not college football or MLS. */
const INJURY_GROUPS = [['ir', 'Injured reserve'], ['out', 'Out'], ['dtd', 'Day-to-day'], ['other', 'Other']];
const injuryCache = new Map(), INJURY_MS = 10*60e3;
const injuryGroup = status => /injured reserve|^ir\b|^il\b|injured list|^\d+-day/i.test(status) ? 'ir'
  : /^out|suspen/i.test(status) ? 'out' : /day.to.day|questionable|doubtful|probable|game.time/i.test(status) ? 'dtd' : 'other';
// The status tag, where the group heading doesn't already say it: "Doubtful" under Day-to-day, "Suspension" under Out
const injuryTag = (k, status) => k === 'ir' ? '' : k === 'out' && /^out$/i.test(status) ? ''
  : k === 'dtd' && /^day.to.day$/i.test(status) ? '' : status;
const injuryWhat = d => [d?.type, d?.detail, d?.side].filter(x => x && !/^not specified$/i.test(x)).join(', ');
// Grouped injury list: rows carry grp and come in display order; item(row) draws one <li>
const injuryBlocks = (rows, item) => INJURY_GROUPS.map(([k, label]) => {
  const list = rows.filter(r => r.grp === k);
  return list.length ? `<div class="outblock ${k}"><div class="outgrp ${k}">${esc(label)}</div><ul class="pvl">${list.map(item).join('')}</ul></div>` : '';
}).join('');
const injuryLeague = league => leagueOf(league).injuries;
function teamInjuries(league, id, refresh){
  return cachedResponse(injuryCache, `${league}:${id}`, refresh ? 0 : INJURY_MS, async () => {
    const core = `${pxCore({ league })}/teams/${id}/injuries`;
    // Any failed request fails the whole report, so a refresh keeps the last full one instead of showing a partial list
    const [list, roster] = await Promise.all([getJSON(core), getJSON(`${API}/${SPORT[league]}/${league}/teams/${id}/roster`)]);
    const people = new Map((roster?.athletes || []).flatMap(g => g.items || [g]).map(a => [String(a.id), a]));
    const refs = (list.items || []).map(x => String(x.$ref || '').replace(/^http:/, 'https:')).filter(Boolean);
    const rows = [];
    let failed = 0; // runPool swallows each item's error: count them
    await runPool(refs, 4, async ref => { try {
      const d = await getJSON(ref);
      const aid = String(d.athlete?.$ref || '').match(/athletes\/(\d+)/)?.[1] || '';
      const status = injuryStatus(d) || 'Injured';
      if (injuryActive(status)) return; // cleared to play: not on the report
      // someone not on the current roster (long-term injured, sent down): their own athlete record has the name
      const a = people.get(aid) || (d.athlete?.$ref ? await getJSON(String(d.athlete.$ref).replace(/^http:/, 'https:')) : null);
      if (!(a?.displayName || a?.fullName)) throw new Error('Injured player unavailable');
      rows.push({ id:aid, name:a.displayName || a.fullName, pos:a.position?.abbreviation || '', status, grp:injuryGroup(status),
        injury:injuryWhat(d.details), back:d.details?.returnDate || '',
        note:d.shortComment || '', date:d.date || '' });
    } catch (e) { failed++; throw e; } });
    if (failed) throw new Error('Injury details unavailable');
    return rows;
  });
}
async function loadInjuries(o, refresh){
  if (!injuryLeague(o.league)) return;
  try {
    o.injuries = await teamInjuries(o.league, o.id, refresh);
    o.injuriesError = false;
  } catch {
    o.injuriesError = true;
  }
}
function renderInjuryReport(o){
  if (!injuryLeague(o.league)) return '';
  const rows = o.injuries;
  const body = !rows ? `<div class="small">${o.injuriesError ? 'The injury report is temporarily unavailable.' : 'Loading the injury report…'}</div>`
    : !rows.length ? '<div class="small">No injuries reported.</div>'
    : injuryBlocks([...rows].sort((a, b) => (a.back || '9').localeCompare(b.back || '9') || a.name.localeCompare(b.name)), r => {
        const back = r.back ? new Date(r.back + 'T12:00:00') : null;
        const meta = [r.injury, back && !isNaN(back) ? `expected back ${shortDate(back)}` : ''].filter(Boolean).join(' · ');
        const tag = injuryTag(r.grp, r.status);
        return `<li><div class="top"><span class="nm">${playerLink(o.league, r.id, esc(r.name))}</span><span class="small">${esc(r.pos)}</span>${tag ? `<span class="tagx">${esc(tag)}</span>` : ''}</div>
          ${meta ? `<div class="meta">${esc(meta)}</div>` : ''}${r.note ? `<div class="meta inj-note">${esc(r.note)}</div>` : ''}</li>`;
      });
  return `<section class="ov-sec" aria-labelledby="ov-injuries"><h2 class="sec" id="ov-injuries">Injury report${rows?.length ? ` <span class="count">${rows.length}</span>` : ''}</h2>
    <div class="box ov-card injury-report">${body}${o.injuries && o.injuriesError ? '<div class="ov-sub">Showing the last available report.</div>' : ''}</div></section>`;
}
// ESPN supplies soccer player stats in match lineups. Keep just the played rows from each final.
const soccerStreakMatches = new Map(), SOCCER_STREAK_MATCHES = 8;
function soccerStreakLineup(league, id, game, refresh){
  return cachedResponse(soccerStreakMatches, `${league}:${id}:${game.id}`, refresh ? 0 : 24*H, async () => {
    const summary = await gameSummary(league, game.id);
    const roster = summary.rosters?.find(r => String(r.team?.id) === id)?.roster;
    const players = (roster || []).filter(p => p.athlete?.id && (p.starter || p.subbedIn)).map(p => {
      const stat = name => num(p.stats?.find(s => s.name === name)?.value);
      return { id:String(p.athlete.id), name:p.athlete.displayName, pos:p.position?.abbreviation,
        goals:stat('totalGoals'), assists:stat('goalAssists') };
    });
    if (!players.length || !players.some(p => p.goals != null && p.assists != null)) throw new Error('Match lineup unavailable');
    return players;
  });
}
async function soccerOverviewStreaks(league, id, finals, refresh, active){
  const recent = finals.slice(-SOCCER_STREAK_MATCHES).reverse();
  const lineups = new Map();
  await runPool(recent, 4, async game => {
    if (active()) lineups.set(game.id, await soccerStreakLineup(league, id, game, refresh));
  });
  // A missing match could have broken a streak. Use only the newest uninterrupted stretch.
  const checked = recent.slice(0, consecutiveGames(recent, game => lineups.has(game.id)));
  if (!checked.length) throw new Error('Recent match lineups unavailable');
  const appearances = new Map();
  for (const game of checked) for (const player of lineups.get(game.id)) {
    if (!appearances.has(player.id)) appearances.set(player.id, []);
    appearances.get(player.id).push(player);
  }
  const rows = [...appearances.values()].flatMap(matches => {
    const streaks = soccerAppearanceStreaks(matches, checked.length < finals.length);
    const [{ id, name, pos }] = matches;
    return streaks.length ? [{ id, name, pos, streaks }] : [];
  });
  return { rows, through:recent[0].date, incomplete:checked.length < recent.length };
}
function soccerAppearanceStreaks(matches, partial = false){
  return [['goals', 'totalGoals'], ['assists', 'goalAssists']].flatMap(([stat, key]) => {
    const n = consecutiveGames(matches, match => match[stat] > 0);
    if (n < 3) return [];
    const atLeast = partial && n === matches.length ? 'at least ' : '';
    return [{ hot:true, n, stats:[key], text:`${stat} in ${atLeast}${n} straight appearances` }];
  });
}
const overviewStreakFinals = (games, league, id, season) => games.filter(g =>
  (!season || !g.season || Number(g.season) === season)
  && (leagueOf(league).typeOneIsRegular || !g.seasonType || [2, 3].includes(Number(g.seasonType)))
  && (String(g.home?.id) === id || String(g.away?.id) === id) && g.date <= Date.now() && confirmedFinals.has(gameKey(league, g.id)));
function pitchingStreaks(log){
  const scoreless = consecutiveGames(log, e => PX_N(e, 'innings') > 0 && (e.st.runs === '0' || e.st.runs === 0));
  const strikeouts = consecutiveGames(log, e => PX_N(e, 'strikeouts') >= 6);
  return [
    ...(scoreless >= 3 ? [{ hot:true, n:scoreless, stats:['runs'], text:`${scoreless} straight scoreless outings` }] : []),
    ...(strikeouts >= 3 ? [{ hot:true, n:strikeouts, stats:['strikeouts'], text:`6+ strikeouts in ${strikeouts} straight outings` }] : []),
  ];
}
async function overviewPlayerStreaks(overview, base, playersData, refresh, active){
  const { id, league } = overview;
  const statsYear = Number(playersData?.requestedSeason?.year);
  let season = Number(overview.schedCurrent) || statsYear;
  const sport = sportOrDefaults(league);
  if (!season && !sport.teamStreaks) throw new Error('Season unavailable');
  let finals = overviewStreakFinals(overview.sched || [], league, id, season);
  let scheduleDelayed = overview.schedDelayed;
  // In the offseason the default schedule can already show next year, while the stats cover the last season played.
  if (!finals.length && statsYear && statsYear < season) {
    season = statsYear;
    finals = overviewStreakFinals(overview.sched || [], league, id, season);
    if (!finals.length) {
      const results = await Promise.allSettled(scheduleUrls(league, base, `season=${season}`).map(url =>
        teamSchedule(url, id, refresh ? 0 : SCHEDULE_MS)));
      if (!active()) return;
      const snapshots = results.map(r => r.value);
      const preceding = { ...overview, season };
      applyTeamSchedule(preceding, snapshots, null, false);
      finals = overviewStreakFinals(preceding.sched, league, id, season);
      scheduleDelayed = results.some(r => r.status === 'rejected' || r.value.stale);
    }
  }
  const latest = finals.at(-1);
  if (!latest) {
    if (scheduleDelayed) throw new Error('Recent games unavailable');
    return { rows:[] };
  }
  if (sport.teamStreaks) return sport.teamStreaks(league, id, finals, refresh, active);
  const data = statsYear && statsYear !== season
    ? await getTeamPlayers(base, `?seasontype=2&season=${season}`, refresh ? 0 : STANDINGS_MS) : playersData;
  if (!Array.isArray(data?.results)) throw new Error('Player stats unavailable');
  const players = playerGroups(data);
  const candidates = sport.streakCandidates(league, players);
  const selected = candidates.filter(({ p }) => p.id && p.name);
  const ids = [...new Set(selected.map(({ p }) => String(p.id)))];
  const finalIds = new Set(finals.map(g => String(g.id)));
  const previous = overview.playerStreaks?.finalId;
  const maxAge = refresh || previous && previous !== latest.id ? 0 : GAME_LOG_MS;
  const logs = new Map();
  await runPool(ids, 4, async aid => {
    if (!active()) return;
    const log = await seasonPlayerGameLog(league, season, aid, maxAge);
    const seen = new Set();
    logs.set(aid, log.filter(g => {
      const eventId = String(g.id);
      if (!finalIds.has(eventId) || seen.has(eventId) || g.teamId != null && String(g.teamId) !== id) return false;
      seen.add(eventId);
      return true;
    }));
  });
  if (ids.length && !logs.size) throw new Error('Player game logs unavailable');
  const matched = new Set([...logs.values()].flatMap(log => log.map(g => String(g.id))));
  const rows = new Map();
  for (const candidate of selected) {
    const { p, goalie, rank } = candidate;
    const aid = String(p.id), log = logs.get(aid);
    if (!log) continue;
    const stats = sport.streakRows(log, candidate);
    const streaks = stats.filter(s => s.n > 0);
    if (!streaks.length) continue;
    const row = rows.get(aid) || { id:aid, name:p.name, pos:p.pos, streaks:[] };
    row.streaks.push(...streaks.filter(s => !row.streaks.some(x => x.text === s.text)));
    rows.set(aid, row);
  }
  return { rows:[...rows.values()], through:finals.findLast(g => matched.has(String(g.id)))?.date, finalId:latest.id,
    season, incomplete:logs.size < ids.length || !!ids.length && !matched.has(String(latest.id)) || scheduleDelayed };
}
function renderOverviewStreaks(overview){
  const data = overview.playerStreaks, error = overview.playerStreaksError;
  const older = data?.season && data.season < Number(overview.schedCurrent) ? seasonLabel(overview.league, data.season) + ' season · ' : '';
  const context = data?.through ? `${error ? 'Last available · ' : ''}${older}Through ${shortDate(data.through)}` : '';
  const list = (data?.rows || []).map(row => {
    const streaks = [...row.streaks].sort((a, b) => b.hot - a.hot || b.n - a.n);
    return { ...row, streaks };
  }).sort((a, b) => b.streaks[0].hot - a.streaks[0].hot || b.streaks[0].n - a.streaks[0].n || a.name.localeCompare(b.name));
  const empty = error && !data ? 'Player streaks are temporarily unavailable.'
    : data ? (data.incomplete ? 'No streaks found in the available game logs.' : 'No notable active streaks.')
      : 'Checking recent games…';
  return `<section class="ov-part team-streaks" aria-labelledby="team-streaks-heading"><h3 id="team-streaks-heading">Player streaks</h3>
    ${context ? `<div class="ov-sub">${esc(context)}</div>` : ''}
    ${list.length ? `<ul class="pvl">${list.map(p => `<li><div class="top"><span class="nm">${playerLink(overview.league, p.id, esc(p.name))}</span>
      <span class="small">${esc(p.pos || '')}</span></div>${p.streaks.map(s => `<div class="meta">${esc(s.text)}</div>`).join('')}</li>`).join('')}</ul>`
      : `<div class="small">${esc(empty)}</div>`}
    ${data?.incomplete ? '<div class="note">Some recent game data is unavailable.</div>' : ''}</section>`;
}
const STENBERG_ID = 8486103;
const ROOKIE_METRICS = [['goals', 'Goals'], ['assists', 'Assists'], ['points', 'Points']];
const ROOKIE_SNAPSHOT_KEY = 'nhlRookies:v1', rookieCache = new Map();
const ROOKIE_EVENING_REFRESH_MS = 5*60e3;
const rookiePacificHour = new Intl.DateTimeFormat('en-US', { hour:'numeric', hourCycle:'h23', timeZone:'America/Los_Angeles' });
const rookiePacificTime = new Intl.DateTimeFormat(undefined, { hour:'numeric', minute:'2-digit', timeZone:'America/Los_Angeles' });
const rookieEvening = () => Number(rookiePacificHour.format(Date.now())) >= 18;
const rookieThroughDate = new Intl.DateTimeFormat(undefined, { month:'short', day:'numeric', timeZone:'UTC' });
const rookieDate = date => rookieThroughDate.format(new Date(date + 'T12:00:00Z'));
function validRookieSnapshot(data){
  const validDay = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') && Number.isFinite(Date.parse(date));
  return Number.isInteger(data?.season) && validDay(data.through) && validDay(data.previousThrough)
    && Date.parse(data.through) - Date.parse(data.previousThrough) === 24*H
    && (data.updatedAt === undefined || typeof data.updatedAt === 'string' && Number.isFinite(Date.parse(data.updatedAt)))
    && Array.isArray(data.players) && data.players.every(player => Number.isInteger(player?.id)
      && typeof player.name === 'string' && /^[A-Z]{3}$/.test(player.team || '')
      && (player.position === undefined || ['', 'C', 'LW', 'RW', 'D'].includes(player.position))
      && ROOKIE_METRICS.every(([key]) => {
        const m = player.stats?.[key];
        return Number.isInteger(m?.total) && m.total >= 0 && Number.isInteger(m.rank) && m.rank >= 1
          && typeof m.tied === 'boolean' && (m.movement === null || Number.isInteger(m.movement));
      }));
}
async function loadRookieWatch(overview, refresh){
  try {
    const maxAge = rookieEvening() ? ROOKIE_EVENING_REFRESH_MS : STANDINGS_MS;
    overview.rookies = await cachedResponse(rookieCache, ROOKIE_SNAPSHOT_KEY, refresh ? 0 : maxAge, async () => {
      const data = await getJSON(ROOKIE_URL, { cache:'no-cache' });
      if (!validRookieSnapshot(data)) throw new Error('Invalid NHL rookie snapshot');
      const saved = overview.rookies;
      if (saved?.through > data.through || (saved?.through === data.through && data.updatedAt
        && (!saved.updatedAt || Date.parse(saved.updatedAt) > Date.parse(data.updatedAt)))) return saved;
      store.set(ROOKIE_SNAPSHOT_KEY, data);
      return data;
    });
    overview.rookiesDelayed = false;
  } catch {
    overview.rookiesDelayed = true;
  }
}
// League ranks can change even if the selected team has no game tonight.
setInterval(async () => {
  if (document.hidden || !rookieEvening()) return;
  const route = currentRoute(), { overview } = page;
  if (route.name !== 'team' || !leagueOf(route.league).rookieWatch || route.tab !== 'overview' || overview?.id !== route.id) return;
  const hash = location.hash, before = overview.rookies, delayed = overview.rookiesDelayed;
  await loadRookieWatch(overview);
  if (page.overview === overview && !document.hidden && location.hash === hash
    && (before !== overview.rookies || delayed !== overview.rookiesDelayed)) renderTeam(page);
}, ROOKIE_EVENING_REFRESH_MS);
const rookieRank = metric => (metric.tied ? 'T-' : '') + ordinal(metric.rank);
const isTopRookie = metric => metric.total > 0 && metric.rank <= 10;
function rookieMovement(change){
  if (change === null) return '<span title="First appearance in the rankings">New</span>';
  if (!change) return '<span title="No rank change">—</span>';
  return `<span class="rookie-${change > 0 ? 'up' : 'down'}" title="${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)} in rank">${change > 0 ? '↑' : '↓'}${Math.abs(change)}</span>`;
}
function renderRookieWatch(team){
  const { overview } = team;
  if (!leagueOf(team.league).rookieWatch) return '';
  const sharks = team.id === '18', data = overview.rookies;
  const pinnedEmpty = sharks ? '<div class="small">Ivar Stenberg has no rookie totals in this snapshot.</div>' : '';
  if (!data) return sharks ? `<section class="ov-part rookie-watch"><h3>Rookie watch</h3>
    <div class="small">${overview.rookiesDelayed ? 'NHL rookie standings are temporarily unavailable.' : 'Loading NHL rookie standings…'}</div></section>` : '';
  const abbreviation = sharks ? 'SJS' : team.info.abbreviation?.toUpperCase();
  const players = data.players.filter(p => p.team === abbreviation &&
    ((sharks && p.id === STENBERG_ID) || ROOKIE_METRICS.some(([key]) => isTopRookie(p.stats[key]))));
  if (!players.length && !sharks) return '';
  const pinned = p => sharks && p.id === STENBERG_ID;
  players.sort((a, b) => Number(pinned(b)) - Number(pinned(a)) || a.stats.points.rank - b.stats.points.rank);
  const playerName = p => `${esc(p.name)} <span class="rookie-player-meta">${esc([p.position, p.team].filter(Boolean).join(' '))}</span>`;
  const lines = players.map(p => `<tr${pinned(p) ? ' class="rookie-featured"' : ''}><th scope="row">${playerName(p)}</th>
    ${ROOKIE_METRICS.map(([key]) => {
      const metric = p.stats[key];
      return `<td class="num"><strong>${metric.total}</strong><div class="rookie-rank">${rookieRank(metric)} · ${rookieMovement(metric.movement)}</div></td>`;
    }).join('')}</tr>`).join('');
  const leaderTables = ROOKIE_METRICS.map(([key, title]) => {
    const top = data.players.filter(p => isTopRookie(p.stats[key])).sort((a, b) => a.stats[key].rank - b.stats[key].rank || a.name.localeCompare(b.name));
    if (!top.length) return '';
    return `<table><caption>${title}</caption><thead><tr><th scope="col">Rookie</th><th scope="col">Rank</th><th scope="col">Total</th></tr></thead>
      <tbody>${top.map(p => `<tr${players.includes(p) ? ' class="rookie-featured"' : ''}><th scope="row">${playerName(p)}</th>
        <td class="num">${rookieRank(p.stats[key])}</td><td class="num">${p.stats[key].total}</td></tr>`).join('')}</tbody></table>`;
  }).join('');
  const delayed = overview.rookiesDelayed || Date.now() - Date.parse(data.through + 'T12:00:00Z') > 2*24*H;
  const context = data.updatedAt ? `Updated ${rookieDate(data.through)}, ${rookiePacificTime.format(new Date(data.updatedAt))} PT` : `Through ${rookieDate(data.through)}`;
  return `<section class="ov-part rookie-watch"><h3>Rookie watch</h3>
    <div class="ov-sub">${delayed ? 'Last available · ' : ''}${context} · Rank change vs ${rookieDate(data.previousThrough)}</div>
    ${sharks && !players.some(pinned) ? pinnedEmpty : ''}
    ${lines ? `<table aria-label="Local NHL rookie rankings"><thead><tr><th scope="col">Rookie</th>
      ${ROOKIE_METRICS.map(([, label]) => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${lines}</tbody></table>` : ''}
    ${leaderTables ? `<details class="rookie-leaders"${team.rookieLeadersOpen ? ' open' : ''}><summary>League top 10</summary>
      <div class="rookie-leader-grid">${leaderTables}</div></details>` : ''}</section>`;
}
async function loadTeamOverview(team, base, maxAge, active){
  const { league, id } = team;
  const local = TEAMS.find(t => t.league === league && t.id === String(id));
  team.info ||= { id, displayName:local.label, logo:logoSrc(local, isDarkTheme()),
    abbreviation:local.abbr.toUpperCase(), overviewFallback:true };
  const o = team.overview = { ...team.overview, id, league, info:team.info, delayed:false, loading:true };
  const L = leagueOf(league);
  if (L.rookieWatch && !o.rookies) {
    const saved = store.get(ROOKIE_SNAPSHOT_KEY, null);
    if (validRookieSnapshot(saved)) o.rookies = saved;
  }
  const redraw = () => { if (active()) renderTeam(team); };
  redraw();
  if (document.hidden) return;
  if (L.rookieWatch) loadRookieWatch(o, maxAge === 0).then(redraw);
  const boardRequest = scoreboardSnapshot(league, maxAge ? SCOREBOARD_MS : 0);
  const board = boardRequest.catch(() => null);
  const busy = (o.sched || []).some(g => isTodayGame(g)) || (o.watch || []).some(x => isTodayGame(x.g));
  const standingsAge = maxAge ? (busy ? 60e3 : STANDINGS_MS) : 0;
  const previousBoard = scoreboards.get(league)?.value;
  const knownYear = Object.hasOwn(o, 'standRequestYear') ? o.standRequestYear
    : team.schedCurrent || (previousBoard && raceBoardSeason(league, { value:previousBoard })) || null;
  const probe = getStandings(league, knownYear, standingsAge).catch(() => null);
  const standingsJob = Promise.all([probe, board, restoreFinals()]).then(async ([initial, scores]) => {
    const reportedYear = Number(initial?.value.season?.year || knownYear);
    const season = Number(raceBoardSeason(league, scores)) ||
      (Date.parse(initial?.value.season?.startDate) > Date.now() ? reportedYear - 1 : reportedYear);
    // In the offseason the default response can carry next year's header with last year's records.
    const different = season && season !== reportedYear;
    const snap = different ? await getStandings(league, season, standingsAge).catch(() => null) : initial;
    if (!active()) return;
    o.standUnavailable = !snap || !season;
    if (o.standUnavailable) {
      o.standStale = !!o.race;
      o.watchUnavailable = true;
      return;
    }
    const race = teamRace(league, snap.value, id);
    const { key, memory } = teamRaceMemory(team, season, race.positions, snap.stale ? 0 : snap.at);
    const watch = () => raceWatchGames(team, scores, season, race, memory, snap);
    Object.assign(o, { raceYear:season, race, moves:memory.moves, standStale:snap.stale, standRequestYear:different ? season : knownYear,
      watchUnavailable:!scores || scores.stale || snap.stale, watch:watch() });
    store.set(key, memory);
    redraw();
    if (snap.stale || !await loadTiebreaks(race, o.watch.map(x => x.g), snap.value) || !active()) return;
    o.watch = watch();
    store.set(key, memory);
    redraw();
  });
  const scheduleJob = loadTeamSchedule(o, base, maxAge, active, redraw, boardRequest).then(() => {
    if (active()) team.info = o.info;
    redraw();
  });
  const playersJob = L.overview === 'players' ? getTeamPlayers(base, '?seasontype=2', maxAge) : null;
  const leadersJob = playersJob?.then(data => {
    if (!active()) return;
    o.leaderYear = data?.requestedSeason?.year;
    o.leaders = overviewLeaders(league, playerGroups(data));
    redraw();
    loadLeaderRanks(o, maxAge === 0).then(() => { if (active()) redraw(); }); // ranks fill in after the tiles
  });
  if (L.overview) Promise.all([scheduleJob, playersJob]).then(async ([, data]) => {
    if (!active()) return;
    o.playerStreaks = await overviewPlayerStreaks(o, base, data, maxAge === 0, active);
    o.playerStreaksError = false;
  }).catch(() => { o.playerStreaksError = true; }).finally(redraw);
  loadInjuries(o, maxAge === 0).then(redraw);
  const newsJob = myTeamKey(team) ? loadNews().then(redraw) : null;
  const results = await Promise.allSettled([scheduleJob, standingsJob, leadersJob, newsJob]);
  if (!active()) return;
  o.loading = false;
  o.scheduleUnavailable = results[0].status === 'rejected';
  o.delayed = results.some(r => r.status === 'rejected') || o.schedDelayed || o.standUnavailable || o.standStale;
}

function overviewRecord(league, row){
  if (!row) return '';
  const { w, l, t, pts, st } = row;
  const L = leagueOf(league), ptsText = pts != null ? ' · ' + pts + ' PTS' : '';
  if (L.otWins) return `${w}-${st.otWins?.value ?? 0}-${st.otLosses?.value ?? 0}-${l}${ptsText}`;
  if (L.otPoint) return `${w}-${l}-${st.otLosses?.value ?? 0}${ptsText}`;
  if (L.draws) return `${w}-${l}-${t}${ptsText}`;
  return `${w}-${l}${t ? '-' + t : ''}`;
}
function renderRaceTable(league, table, saved){
  // Saved picks can predate the narrower standings excerpts.
  const first = table.rows.findIndex(row => row.role);
  const excerpt = first < 0 ? table.rows : table.rows.slice(first, table.rows.findLastIndex(row => row.role) + 1);
  const rows = excerpt.map(({ rank, name, role, value }, i) => {
    const gap = i && rank > excerpt[i - 1].rank + 1;
    const label = role === 'local' ? 'Your team' : role === 'rival' ? 'Rival' : '';
    return `${gap ? '<tr class="race-rank-gap"><td colspan="3"><span aria-hidden="true">…</span><span class="visually-hidden">Standings rows omitted</span></td></tr>' : ''}
      <tr${label ? ` class="race-${role}"` : ''}><td class="num">${esc(rank)}</td><th scope="row">${esc(name)}${label ? ` <span class="race-role">${label}</span>` : ''}</th>
      <td class="num">${esc(value)}</td></tr>`;
  }).join('');
  return `<div class="race-standings-box"><table class="race-standings"><caption>${esc(table.name)}${saved ? ' <span class="race-role">At time of pick</span>' : ''}</caption>
    <thead><tr><th scope="col">Rank</th><th scope="col">Team</th><th scope="col">${pointsLeague(league) ? 'PTS' : 'Record'}</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}
function raceGameCard(item){
  const { g, cheer, tables, reason, saved, both, outcome, helpful, upsetReason, why } = item;
  const status = g.state === 'pre' ? fmtTime(g.date) : g.detail || (g.state === 'in' ? 'Live' : 'Final');
  const score = g.state !== 'pre' && g.away.score != null && g.home.score != null ? ` · ${g.away.score}–${g.home.score}` : '';
  const stale = g.state === 'in' && g.staleAt != null ? ` · as of ${fmtTime(new Date(g.staleAt))}` : '';
  const hasPick = !both && g.state !== 'post';
  const advice = both ? 'No clear rooting pick' : outcome || (hasPick ? `Root for ${watchTeamPhrase(g.league, cheer)}` : 'Result pending confirmation');
  return `<article class="race-card">
    <h3 class="${hasPick || helpful ? 'race-good' : ''}">${esc(advice)}</h3>
    <div class="race-details">
      <a class="race-matchup" href="#/g/${g.league}/${esc(g.id)}">${img(g.away.logo, 'logo')}${esc(watchTeamName(g.away))} at ${img(g.home.logo, 'logo')}${esc(watchTeamName(g.home))}</a>
      <span class="small">${esc(fmtDay(g.date) + ' · ' + status + score + stale)}</span>
      ${regionMatchup(g.league, g.away.id, g.home.id)}
    </div>
    ${why && hasPick ? `<div class="small">${esc(why)}</div>` : ''}
    ${tables?.length ? tables.map(table => renderRaceTable(g.league, table, saved)).join('') : reason ? `<div class="small">${esc(reason)}</div>` : ''}
    ${upsetReason ? `<div class="small">${esc(upsetReason)}</div>` : ''}
  </article>`;
}
/* Season results chart: one bar per finished game, grouped by month. Up for a win, down for a loss, height the margin;
   solid for home, an outline for away; a draw is a short grey tick. Hover for the game, click for its page. */
function resultsChart(games, league, teamId){
  // Season type 1 is preseason, except in soccer, where ESPN uses it for the regular season (as regularRaceGame does)
  const preseason = g => !leagueOf(league).typeOneIsRegular && Number(g.seasonType) === 1;
  const scored = v => v != null && v !== '' && Number.isFinite(Number(v)); // a missing score isn't 0
  const rows = games.filter(g => g.state === 'post' && !preseason(g)).flatMap(g => {
    const home = String(g.home?.id) === String(teamId), me = home ? g.home : g.away, opp = home ? g.away : g.home;
    if (!scored(me?.score) || !scored(opp?.score)) return [];
    const a = Number(me.score), b = Number(opp.score);
    return Number.isFinite(a) && Number.isFinite(b) ? [{ g, home, opp, a, b, margin:a - b }] : [];
  });
  if (rows.length < 2) return '';
  // Bars sized to fill about 880px (the card on a laptop); the SVG scales down on narrower screens
  const n = rows.length, gap = n <= 90 ? 3 : 2, monthCount = new Set(rows.map(r => `${r.g.date.getFullYear()}-${r.g.date.getMonth()}`)).size;
  const barW = Math.max(3, Math.min(18, Math.floor((880 - monthCount * 8) / n) - gap)), monthGap = barW + 8;
  const half = 48, top = 4, maxM = Math.max(...rows.map(r => Math.abs(r.margin)), 1);
  const h = m => Math.max(3, Math.round(Math.abs(m) / maxM * half));
  const monthOf = r => `${r.g.date.getFullYear()}-${r.g.date.getMonth()}`;
  let x = 0, prev = null;
  const months = [], bars = [];
  for (const r of rows) {
    if (prev !== null && monthOf(r) !== prev) x += monthGap - gap;
    if (monthOf(r) !== prev) months.push({ x, end:x, label:r.g.date.toLocaleString('en-US', { month:'short' }) });
    months.at(-1).end = x + barW;
    prev = monthOf(r);
    const y0 = top + half, color = r.margin > 0 ? 'var(--good)' : r.margin < 0 ? 'var(--live)' : 'var(--muted)';
    const bh = r.margin ? h(r.margin) : 2, y = r.margin > 0 ? y0 - bh : r.margin < 0 ? y0 : y0 - 1;
    const res = r.margin > 0 ? 'W' : r.margin < 0 ? 'L' : 'D';
    const extra = /OT|SO|\/\d/.test(r.g.detail || '') ? ` (${String(r.g.detail).replace(/^Final\/?/, '') || 'OT'})` : '';
    const tip = `${fmtDay(r.g.date)} · ${r.home ? 'vs' : '@'} ${r.opp?.name || r.opp?.abbr || ''} · ${res} ${r.a}–${r.b}${extra}`;
    const inset = r.home ? 0 : 0.75; // an outline sits inside the bar's box
    bars.push(`<a href="#/g/${esc(league)}/${esc(r.g.id)}" class="rc-bar" data-tip="${esc(tip)}" aria-label="${esc(tip)}"><title>${esc(tip)}</title>
      <rect class="rc-hit" x="${x - gap / 2}" y="${top}" width="${barW + gap}" height="${half * 2}" fill="transparent"/>
      <rect x="${x + inset}" y="${y + inset}" width="${barW - inset * 2}" height="${Math.max(1, bh - inset * 2)}" fill="${r.home ? color : 'none'}"
        stroke="${r.home ? 'none' : color}" stroke-width="${r.home ? 0 : 1.5}"/></a>`);
    x += barW + gap;
  }
  const width = x - gap, base = top + half, labelY = top + half * 2 + 14;
  const axis = months.map(m => `<line x1="${m.x}" x2="${m.end}" y1="${base}" y2="${base}" class="rc-base"/>
    <line x1="${m.x}" x2="${m.end}" y1="${top + half * 2 + 3}" y2="${top + half * 2 + 3}" class="rc-month"/>
    <text x="${m.x}" y="${labelY}" class="rc-label">${esc(m.label)}</text>`).join('');
  const wins = rows.filter(r => r.margin > 0).length, losses = rows.filter(r => r.margin < 0).length, draws = n - wins - losses;
  const homeRec = rows.filter(r => r.home), awayRec = rows.filter(r => !r.home);
  const rec = list => `${list.filter(r => r.margin > 0).length}–${list.filter(r => r.margin < 0).length}${draws ? `–${list.filter(r => !r.margin).length}` : ''}`;
  return `<section class="ov-part ov-wide results-chart"><h3>Season results</h3>
    <div class="ov-sub">Bar height is the margin · <span class="rc-key home"></span> home ${rec(homeRec)} · <span class="rc-key away"></span> away ${rec(awayRec)} · tap a bar for the game</div>
    <div class="rc-wrap"><svg viewBox="-2 0 ${width + 4} ${labelY + 4}" width="${width + 4}" role="img" aria-label="Season results: ${wins} wins, ${losses} losses${draws ? `, ${draws} draws` : ''}">${axis}${bars.join('')}</svg></div>
    <div class="rc-tip small" aria-live="polite">&nbsp;</div></section>`;
}
/* ---------- Right now: what a fan should know ---------- */
// Up to three lines at the top of a team's overview, from what the page already loads: the game on now, a long break or
// the next game, a run of wins or losses (the season's longest?) or one just ended, a climb in the standings, the
// hottest player, a new injury (weighted up for a regular or a player who's out) and the newest story. Each candidate
// has a weight; the three heaviest show, one of each kind.
const BRIEF_BREAK_DAYS = 5, BRIEF_INJURY_DAYS = 4, BRIEF_NEWS_HOURS = 24;
function teamBriefItems(o, league, id, newsItems = [], now = Date.now()){
  const out = [], games = o.sched || [], mine = g => String(g.home.id) === String(id) ? g.home : g.away;
  const opp = g => mine(g) === g.home ? g.away : g.home, at = g => mine(g) === g.away ? '@' : 'vs';
  const oppName = g => opp(g).short || opp(g).name, link = g => `#/g/${league}/${encodeURIComponent(g.id)}`;
  const live = games.find(g => g.state === 'in');
  // a score kept from before ESPN stopped answering says when it's from, like the schedule rows (srow)
  if (live) out.push({ kind:'game', w:100, lead:`Live ${at(live)} ${oppName(live)}`, href:link(live),
    text:`${mine(live).score ?? 0}–${opp(live).score ?? 0} · ${live.detail}${live.staleAt == null ? '' : ` · as of ${fmtTime(new Date(live.staleAt))}`}` });
  // Results, oldest first: W, L or T (an overtime loss is a loss). Only games played to a final: a canceled or
  // postponed game ESPN lists as over isn't a result (like isConfirmedFinal on the home cards).
  const played = g => g.state === 'post' && g.completed !== false && !/cancel|postpon|abandon|suspend/i.test(g.detail || '');
  const finals = games.filter(g => played(g) && mine(g).score != null && opp(g).score != null).sort((a, b) => a.date - b.date);
  // ESPN's winner flags (they settle a shootout), else the score
  const result = g => { const a = num(mine(g).score), b = num(opp(g).score);
    return mine(g).winner ? 'W' : opp(g).winner ? 'L' : a > b ? 'W' : a < b ? 'L' : 'T'; };
  const next = games.filter(g => g.state === 'pre' && g.date > now).sort((a, b) => a.date - b.date)[0];
  if (!live && next) {
    const last = finals.at(-1), gap = last ? (next.date - last.date) / 864e5 : 0, away = (next.date - now) / 864e5;
    const when = sameDay(next.date, new Date(now)) ? `tonight, ${fmtTime(next.date)}` : `${fmtDay(next.date)}, ${fmtTime(next.date)}`;
    if (gap >= BRIEF_BREAK_DAYS && away >= 2) out.push({ kind:'game', w:58, lead:`${Math.round(gap)} days between games`, text:`next ${at(next)} ${oppName(next)}, ${fmtDay(next.date)}`, href:link(next) });
    else if (away <= 1.5) out.push({ kind:'game', w:44, lead:`Next ${at(next)} ${oppName(next)}`, text:when, href:link(next) });
  }
  // (not from a schedule kept after a failed refresh: the latest result may be missing)
  if (finals.length && !o.schedDelayed) {
    const runs = [];
    for (const g of finals) { const r = result(g); if (runs.at(-1)?.r === r) runs.at(-1).n++; else runs.push({ r, n:1, end:g }); }
    const cur = runs.at(-1), prev = runs.at(-2), longest = Math.max(...runs.filter(x => x.r === cur.r).map(x => x.n));
    const word = { W:'Won', L:'Lost', T:'Tied' }[cur.r];
    if (cur.r !== 'T' && cur.n >= 3) {
      const best = cur.n === longest && runs.filter(x => x.r === cur.r && x.n === longest).length === 1 && finals.length >= 10 ? 'their longest run this season' : '';
      out.push({ kind:'streak', w:Math.min((cur.r === 'W' ? 50 : 46) + 3 * cur.n, 90), lead:`${word} ${cur.n} straight`, text:best }); // below a live game
    } else if (cur.n === 1 && prev && prev.r !== 'T' && prev.n >= 4) {
      out.push({ kind:'streak', w:47, lead:`${prev.r === 'W' ? 'Winning' : 'Losing'} streak over`, text:`${word.toLowerCase()} ${fmtDay(cur.end.date)} after ${prev.n} straight ${prev.r === 'W' ? 'wins' : 'losses'}`, href:link(cur.end) });
    }
  }
  // A climb in the standings since the last look (kept a day or two: teamRaceMemory); else where the playoff race stands.
  // Not from standings kept after a failed refresh.
  const positions = o.standStale || o.standUnavailable ? [] : o.race?.positions || [], moved = positions.find(p => o.moves?.[p.key]?.to < o.moves?.[p.key]?.from);
  const race = positions.find(p => p.target) || positions.find(p => p.slot && p.key !== 'division');
  if (moved) {
    const move = o.moves[moved.key];
    out.push({ kind:'standings', w:48, lead:`Up to ${ordinal(move.to)} in ${moved.name}`, text:`from ${ordinal(move.from)}${move.slot ? ` · ${move.slot}` : ''}` });
  } else if (race) out.push({ kind:'standings', w:race.target ? 34 : 24, lead:`${ordinal(race.rank)} in ${race.name}`, text:race.target || race.slot });
  // The hottest player streak of 3+ games (cold ones count for less), only while it's current: not after a failed
  // refresh, from an earlier season, or through an older game than the team's latest final
  const ps = o.playerStreaks, latest = finals.at(-1)?.date;
  const current = ps && !o.playerStreaksError && !(ps.season && o.schedCurrent && Number(ps.season) < Number(o.schedCurrent))
    && !(latest && ps.through && latest - new Date(ps.through) > 12 * 3600e3);
  const streak = (current ? ps.rows || [] : []).flatMap(r => r.streaks.filter(s => s.n >= 3).map(s => ({ r, s })))
    .sort((a, b) => b.s.hot - a.s.hot || b.s.n - a.s.n)[0];
  if (streak) out.push({ kind:'player', w:(streak.s.hot ? 36 : 28) + Math.min(streak.s.n, 15), lead:streak.r.name, text:streak.s.text, player:streak.r.id });
  // A new injury: reported in the last few days; a season leader or a player who's out matters most. Not from a report
  // kept after a failed refresh (he may have been cleared since).
  const leaders = new Set((o.leaders || []).map(l => String(l.id)));
  const fresh = (o.injuriesError ? [] : o.injuries || []).filter(r => r.date && now - Date.parse(r.date) <= BRIEF_INJURY_DAYS * 864e5 && now >= Date.parse(r.date) - 864e5)
    .map(r => ({ r, w:(leaders.has(String(r.id)) ? 52 : r.grp === 'ir' || r.grp === 'out' ? 46 : 26) }))
    .sort((a, b) => b.w - a.w || Date.parse(b.r.date) - Date.parse(a.r.date));
  if (fresh.length) {
    const { r, w } = fresh[0], back = r.back ? new Date(r.back + 'T12:00:00') : null;
    const what = [injuryTag(r.grp, r.status) || { ir:'Injured reserve', out:'Out', dtd:'Day-to-day' }[r.grp] || r.status, r.injury,
      back && !isNaN(back) ? `expected back ${shortDate(back)}` : ''].filter(Boolean).join(' · ');
    out.push({ kind:'injury', w, lead:`${r.name}${r.pos ? ` (${r.pos})` : ''}`, text:what + (fresh.length > 1 ? ` · ${fresh.length - 1} more new on the injury report` : ''), player:r.id });
  }
  // The newest story
  const story = newsItems.filter(i => !i.stale && now - Date.parse(i.published) <= BRIEF_NEWS_HOURS * 3600e3)
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published))[0];
  if (story) out.push({ kind:'news', w:now - Date.parse(story.published) <= 6 * 3600e3 ? 40 : 32, lead:story.sourceName, text:story.title, url:story.url });
  const seen = new Set();
  return out.sort((a, b) => b.w - a.w).filter(x => !seen.has(x.kind) && seen.add(x.kind)).slice(0, 3);
}
function renderTeamBrief(team){
  const { league, id, overview = {} } = team, key = myTeamKey(team), news = key && newsState.data ? newsState.data.items.filter(i => i.team === key) : [];
  const items = teamBriefItems(overview || {}, league, id, news);
  if (!items.length) return '';
  const body = x => {
    const lead = x.player ? playerLink(league, x.player, esc(x.lead)) : esc(x.lead);
    const text = x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.text)}</a>` : x.href ? `<a href="${esc(x.href)}">${esc(x.text)}</a>` : esc(x.text);
    return `<li class="brief-${x.kind}"><b>${lead}</b>${x.text ? ` ${text}` : ''}</li>`;
  };
  return `<section class="ov-sec" aria-labelledby="ov-now"><h2 class="sec" id="ov-now">Right now</h2>
    <div class="box ov-card team-brief"><ul>${items.map(body).join('')}</ul></div></section>`;
}
function renderTeamOverview(team){
  const o = team.overview || {}, race = o.race, league = team.league;
  const games = o.sched || [], finals = games.filter(g => g.state === 'post').slice(-3).reverse();
  const next = [...games.filter(g => g.state === 'in'), ...games.filter(g => g.state === 'pre' && g.date > Date.now())].slice(0, 2);
  const awaiting = o.loading ? 'Loading…' : 'No data available.';
  const scheduleList = (items, empty) => items.length ? '<div class="slist">' + items.map(g => srow(team, g)).join('') + '</div>'
    : `<div class="small">${esc(o.loading ? awaiting : o.scheduleUnavailable ? 'Schedule unavailable.' : empty)}</div>`;
  const positions = (race?.positions || []).map(p => {
    const move = o.moves?.[p.key];
    const celebration = isMine(league, team.id) && move?.to === p.rank
      ? `<div class="race-good">Up from ${ordinal(move.from)} to ${ordinal(move.to)}${move.slot ? ' · ' + esc(move.slot) : ''}</div>` : '';
    return `<li><div><b>${esc(p.name)}</b>
      ${p.slot || p.target ? `<div class="small">${esc(p.slot || p.target)}</div>` : ''}${celebration}</div>
      <b class="num">${ordinal(p.rank)}</b></li>`;
  }).join('');
  const row = race?.positions[0]?.mine;
  const streak = streakText(row?.st.streak?.displayValue);
  const soccerStats = [['Goals for', row?.st.pointsFor], ['Goals against', row?.st.pointsAgainst], ['Goal difference', row?.st.pointDifferential]]
    .filter(([, stat]) => stat?.value != null).map(([label, stat]) => ({ label, value:stat.displayValue ?? stat.value }));
  const teamStats = leagueOf(league).overview === 'team';
  const leaders = teamStats ? soccerStats : o.leaders || [];
  const statYear = teamStats ? o.raceYear : o.leaderYear;
  // Leaders as tiles: the stat, the number, then who
  const statRows = leaders.map(({ label, value, detail, id, group, stat }) => {
    const ranks = o.leaderRanks?.[id], rank = leagueRankText(league, ranks?.[`${group}.${stat}`] || ranks?.[stat]);
    return `<div class="overview-leader"><span class="lbl">${esc(label)}</span>
      <b class="num">${esc(value)}</b>${detail ? `<span class="who">${playerLink(league, id, esc(detail))}</span>` : ''}${rank ? `<span class="lrk">${esc(rank)}</span>` : ''}</div>`;
  }).join('');
  const key = myTeamKey(team), mine = isMine(league, team.id);
  const yearTag = y => y ? ` <span class="count">${esc(seasonLabel(league, y))}</span>` : '';
  // Four sections, each one card, labeled like News: Games, Standings (with the rooting picks), Players, News
  const picks = mine ? topRaceWatchGames(o.watch || []) : [];
  const watch = mine ? `<section class="ov-part overview-watch"><h3>Games to watch</h3>
      ${o.watchUnavailable ? '<div class="ov-sub">Latest scores or standings are delayed.</div>' : ''}
      ${picks.length ? `<div class="ov-watch-grid">${picks.map(raceGameCard).join('')}</div>` :
        `<div class="small">${o.loading ? 'Checking the standings race…' : o.standUnavailable || o.watchUnavailable
          ? 'The standings race is temporarily unavailable.' : 'No nearby rivals on the current scoreboard.'}</div>`}</section>` : '';
  const rookies = renderRookieWatch(team);
  return `${renderTeamBrief(team)}<section class="ov-sec" aria-labelledby="ov-games"><h2 class="sec" id="ov-games">Games</h2>
    <div class="box ov-card ov-split">
      <section class="ov-part"><h3>${next[0]?.state === 'in' ? 'Live & upcoming' : 'Next games'}</h3>
        ${scheduleList(next, 'No upcoming games on the schedule.')}</section>
      <section class="ov-part"><h3>Recent results</h3>${scheduleList(finals, 'No recent results this season.')}</section>
      ${resultsChart(games, league, team.id)}
    </div></section>
    <section class="ov-sec" aria-labelledby="ov-standings"><h2 class="sec" id="ov-standings">Standings${yearTag(o.raceYear)}</h2>
    <div class="box ov-card${watch ? ' ov-split' : ''}">
      <section class="ov-part">
        ${positions ? `<ul class="overview-ranks">${positions}</ul>${streak ? `<div class="ov-sub">${esc(streak)}</div>` : ''}`
          : `<div class="small">${esc(awaiting)}</div>`}
        ${o.standStale ? '<div class="ov-sub">Showing the last available standings.</div>' : ''}</section>
      ${watch}
    </div></section>
    ${renderInjuryReport(o)}
    ${!leagueOf(league).overview ? '' : `<section class="ov-sec" aria-labelledby="ov-players"><h2 class="sec" id="ov-players">${teamStats ? 'Team' : 'Players'}${yearTag(statYear)}</h2>
    <div class="box ov-card">
      <section class="ov-part"><h3>${teamStats ? 'Season stats' : 'Season leaders'}</h3>
        ${statRows ? `<div class="ov-tiles">${statRows}</div>` : `<div class="small">${esc(awaiting)}</div>`}</section>
      ${renderOverviewStreaks(o)}
      ${rookies}
    </div></section>`}
    ${key ? newsBlock({ team:key, limit:3 }) : ''}`;
}

async function loadTeamStats(team, base, maxAge){
  const want = team.statSeason;
  const get = async (y) => {
    const q = `?seasontype=${team.stype}` + (y ? `&season=${y}` : '');
    const [st, pl, sc] = await Promise.all([getJSON(`${base}/statistics${q}`), getTeamPlayers(base, q, maxAge),
      sportOrDefaults(team.league).pointsFromSchedule ? teamSchedule(`${base}/schedule${q}`, team.id, maxAge).then(snap => snap.value).catch(() => null) : null]);
    let pf = 0, pa = 0, n = 0, lastGame = null;
    for (const e of sc?.events || []) {
      const c = e.competitions?.[0];
      if (!c?.status?.type?.completed) continue;
      const me = (c.competitors || []).find(x => String(x.team?.id) === String(team.id));
      const op = (c.competitors || []).find(x => x !== me);
      const a = num(scoreOf(me?.score)), b = num(scoreOf(op?.score));
      if (a == null || b == null) continue;
      pf += a; pa += b; n++;
      const dt = new Date(e.date);
      if (!lastGame || dt > lastGame) lastGame = dt;
    }
    st.pointsPerGame = n ? { pf:pf / n, pa:pa / n } : null;
    st.lastGame = lastGame;
    const hasPlayers = (pl.results || []).some(c => (c.leaders || []).length);
    return { st, pl, hasPlayers, year:pl.requestedSeason?.year || st.requestedSeason?.year || y };
  };
  let d = await get(want);
  if (!want) team.statCurrent ||= d.year;
  team.note = '';
  if (!d.hasPlayers && !team.statSeason && d.year) {
    const prev = await get(d.year - 1).catch(() => null);
    if (prev?.hasPlayers) { team.note = `The ${seasonLabel(team.league, d.year)} season hasn't started, so this shows ${seasonLabel(team.league, prev.year)}.`; d = prev; }
  }
  team.statCurrent ||= d.year;
  team.statSeason = d.year;
  team.stats = d.st;
  team.players = d.pl;
  team.nba = null;
  team.nhlL = null;
  const ranks = leagueOf(team.league).leagueRanks;
  team.ranksLoading = ranks === 'nhlApi' || (ranks === 'nbaStats' && team.stype === 2);
  const cats = (d.pl.results || []).filter(c => (c.leaders || []).length).map(c => c.name);
  if (!cats.includes(team.cat)) { team.cat = cats[0] || null; team.sort = null; }
}

async function loadTeamRanks(team, active){
  try {
    if (leagueOf(team.league).leagueRanks === 'nbaStats') team.nba = await nbaLeague(team.statSeason, team.id, team.stats);
    else team.nhlL = await nhlLeague(team.statSeason, team.stype);
  } catch {
    // The team stats can still be shown without league ranks.
  }
  if (!active()) return;
  team.ranksLoading = false;
  renderTeam(team);
  if (team.rmode === 'last10') loadLast10(team);
}

// The team banner's colors: a main color dark enough for white text (the team's color, else its alternate, else the
// color darkened) and an accent stripe in the other one. Pure.
function bannerColors(t, altColor = t?.alternateColor){
  const main = hexColor(t?.color), alt = hexColor(altColor), readable = c => c && luminance(c) <= .18;
  let base = readable(main) ? main : readable(alt) ? alt : null, stripe = base === main ? alt : main;
  if (!base) { base = main || alt || '#334155'; for (let k = .2; !readable(base) && k <= 1; k += .1) base = mixHex(main || alt || '#334155', '#000000', k); }
  if (!stripe || colorDist(stripe, base) < 40) stripe = mixHex(base, '#ffffff', .45);
  return [base, stripe];
}
const bannerStyle = (t, alt) => { const [a, b] = bannerColors(t, alt); return `--lc:${a};--lc2:${b}`; };
// The schedule feed the team page loads has no alternate color; ESPN's core team record does (and, unlike the site
// API's team details, lets web pages read it). Fetched once a week per team,
// then the banner gets its updated colors.
const teamColorCache = new Map();
function loadTeamAltColor(team){
  if (!team.info || team.altColor !== undefined) return;
  team.altColor = team.info.alternateColor ?? null; // asked (or already known)
  if (team.altColor) return;
  const key = `${team.league}/${team.id}`;
  snapshotJSON(teamColorCache, `${CORE_API}/${SPORT[team.league]}/leagues/${team.league}/teams/${team.id}`, 7 * 24 * H).then(snap => {
    // the team's page as it is now: a refresh may have replaced the one that asked, or another page may be on screen
    const alt = snap.value?.alternateColor, latest = keptPages.team;
    if (!alt || !latest || `${latest.league}/${latest.id}` !== key) return;
    latest.altColor = alt;
    const r = currentRoute();
    if (latest !== page || r.name !== 'team' || `${r.league}/${r.id}` !== key || !latest.info) return;
    const banner = $('#app .team-banner');
    if (!banner) return;
    const [main, accent] = bannerColors(latest.info, alt);
    banner.style.setProperty('--lc', main);
    banner.style.setProperty('--lc2', accent);
  }).catch(() => {});
}
// Draws the team page, if this is still the one on screen
function renderTeam(team){
  if (team !== page) return;
  const t = team.info, league = team.league, key = myTeamKey(team);
  loadTeamAltColor(team);
  if (team.tab === 'stats') settlePlayerTable(team);
  const local = isLocal(league, team.id), href = `#/t/${league}/${esc(t.id)}`;
  document.title = `${t.displayName} · ${APP_NAME}`;
  const body = team.tab === 'overview' ? renderTeamOverview(team) : team.tab === 'schedule' ? renderTeamSchedule(team) : team.tab === 'standings' ? renderStandings(team)
    : team.tab === 'news' ? newsBlock({ team:key, limit:200 }) : team.tab === 'roster' ? renderRoster(team)
    : !leagueOf(league).seasonStats ? '<div class="empty">Season stats are unavailable.</div>' : renderTeamStatsPage(team);
  $('#app').innerHTML = `${backLink()}
    <div class="team-hero team-banner" style="${bannerStyle(t, team.altColor)}">
      ${img(logoOf(t), 'tlogo lhlogo', t.abbreviation)}
      <div><div class="tname">${esc(t.displayName)}</div>
      <div class="small">${esc(teamHeaderLine(team))}</div></div>
    </div>
    <div class="tabs" role="tablist">
      ${local ? `<a class="tab" role="tab" href="${href}" aria-selected="${team.tab === 'overview'}">Overview</a>` : ''}
      <a class="tab" role="tab" href="${href}${local ? '/schedule' : ''}" aria-selected="${team.tab === 'schedule'}">Schedule</a>
      ${!leagueOf(league).seasonStats ? '' : `<a class="tab" role="tab" href="#/t/${league}/${esc(t.id)}/stats" aria-selected="${team.tab === 'stats'}">Team Stats</a>`}
      <a class="tab" role="tab" href="#/t/${league}/${esc(t.id)}/standings" aria-selected="${team.tab === 'standings'}">Standings</a>
      ${key ? `<a class="tab" role="tab" href="#/t/${league}/${esc(t.id)}/news" aria-selected="${team.tab === 'news'}">News</a>` : ''}
      ${hasRoster(league) ? `<a class="tab" role="tab" href="#/t/${league}/${esc(t.id)}/roster" aria-selected="${team.tab === 'roster'}">Roster</a>` : ''}
    </div>${body}`;
  linkPlayerNames($('#app'), league, playerNameIndex(team));
  wireTeam();
  wireNews('team', () => renderTeam(page));
}
function seasonSelect(current, selected, league){
  if (!current) return '';
  const ys = [current, current - 1, current - 2];
  return `<label class="small seasonsel">Season <select data-season>${ys.map(y => `<option value="${y}" ${y === selected ? 'selected' : ''}>${esc(seasonLabel(league, y))}</option>`).join('')}</select></label>`;
}
function srow(team, g){
  const myId = String(team.info.id);
  const me = String(g.home.id) === myId ? g.home : g.away;
  const opp = me === g.home ? g.away : g.home;
  const at = me === g.away ? '@' : 'vs';
  let res;
  if (g.state === 'post' && me.score != null && opp.score != null) {
    const L = leagueOf(team.league), w = me.winner ? 'W' : opp.winner ? 'L' : L.draws ? 'D' : 'T';
    const extra = L.otPoint ? (/SO/.test(g.detail) ? ' SO' : /OT/.test(g.detail) ? ' OT' : '') : '';
    res = `<span class="wl ${w}">${w}</span> <span class="num">${esc(me.score)}–${esc(opp.score)}${extra}</span>`;
  } else if (g.state === 'post') res = `<span class="small">${esc(g.detail || 'Final')}</span>`;
  else if (g.state === 'in') {
    const age = g.staleAt == null ? '' : ` · as of ${fmtTime(new Date(g.staleAt))}`;
    res = `<span class="${age ? 'status-stale' : 'status-live'}">${esc(me.score ?? 0)}–${esc(opp.score ?? 0)} · ${esc(g.detail + age)}</span>`;
  }
  else res = `<span class="small">${esc(fmtTime(g.date))}</span>`;
  const oppTeam = { id:opp.id, displayName:opp.name, abbreviation:opp.abbr };
  return `<a class="srow" href="#/g/${team.league}/${esc(g.id)}">
    <span class="sdate">${esc(fmtDay(g.date))}</span>
    <span class="sopp"><span class="vs">${at}</span>${teamLink(team.league, oppTeam, img(opp.logo, 'logo', opp.abbr), true)}<span class="oppname"><span class="nm">${esc(opp.short || opp.name)}</span>${regionMatchup(g.league, g.away.id, g.home.id)}${playoffLabel(g)}</span></span>
    <span class="sres">${res}</span>
    ${showBayTV && g.state === 'pre' ? `<span class="sbay">${bayPill(g.bay)}</span>` : ''}</a>`;
}
// Today: anything on today's date, in any state, plus a game still live after midnight
const isTodayGame = (g, now = new Date()) => g.state === 'in' || sameDay(g.date, now);
function renderTeamSchedule(team){
  const gs = team.sched || [];
  const today = gs.filter(g => isTodayGame(g));
  const up = gs.filter(g => g.state === 'pre' && !isTodayGame(g));
  const past = gs.filter(g => g.state === 'post').reverse(); // the record counts today's final too
  const results = past.filter(g => !isTodayGame(g));
  const won = g => (String(g.home.id) === String(team.info.id) ? g.home : g.away).winner;
  const w = past.filter(won).length;
  // Hockey records separate overtime and shootout losses. PWHL also separates extra-time wins.
  const L = leagueOf(team.league);
  const otl = L.otPoint ? past.filter(g => !won(g) && /OT|SO/.test(g.detail)).length : 0;
  const otw = L.otWins ? past.filter(g => won(g) && /OT|SO/.test(g.detail)).length : 0;
  const lost = g => (String(g.home.id) === String(team.info.id) ? g.away : g.home).winner;
  const d = L.draws ? past.filter(g => !won(g) && !lost(g)).length : 0; // soccer draws: W-L-D
  const recText = L.otWins ? `${w - otw}–${otw}–${otl}–${past.length - w - otl}`
    : L.otPoint ? `${w}–${past.length - w - otl}–${otl}` : d ? `${w}–${past.length - w - d}–${d}` : `${w}–${past.length - w}`;
  const SHOW = 10;
  const sec = (key, title, list, empty) => {
    const all = team.showAll?.[key];
    const shown = all ? list : list.slice(0, SHOW);
    return `<section><h2 class="sec">${esc(title)} <span class="count">${list.length || ''}</span></h2>` +
      (list.length ? `<div class="slist">${shown.map(g => srow(team, g)).join('')}</div>` : `<div class="empty">${esc(empty)}</div>`) +
      (list.length > SHOW ? `<button class="iconbtn more" data-showall="${key}">${all ? 'Show fewer' : `Show all ${list.length}`}</button>` : '') + `</section>`;
  };
  return `<div class="toolbar">${seasonSelect(team.schedCurrent, team.season, team.league)}${past.length ? `<span class="small">${recText} in completed games</span>` : ''}</div>
    ${today.length ? sec('today', 'Today', today, '') : ''}
    <div class="schedcols">${sec('up', 'Upcoming', up, 'No upcoming games this season.')}${sec('past', 'Results', results, 'No completed games this season yet.')}</div>`;
}
