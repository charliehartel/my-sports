import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const STATS_URL = 'https://api.nhle.com/stats/rest/en/skater/summary';
const NHL_WEB = 'https://api-web.nhle.com/v1';
const CATEGORIES = ['goals', 'assists', 'points'];
const POSITIONS = { C:'C', L:'LW', R:'RW', D:'D', LW:'LW', RW:'RW' };
const FINAL_STATES = new Set(['FINAL', 'OFF']);
const PLAYING_STATES = new Set(['LIVE', 'CRIT']);
const hasStarted = state => FINAL_STATES.has(state) || PLAYING_STATES.has(state);
const PACIFIC = 'America/Los_Angeles';
const pacificDay = new Intl.DateTimeFormat('en-US', { year:'numeric', month:'2-digit', day:'2-digit', timeZone:PACIFIC });
const pacificHour = new Intl.DateTimeFormat('en-US', { hour:'numeric', hourCycle:'h23', timeZone:PACIFIC });
const day = (now, daysAgo) => {
  const { year, month, day:date } = Object.fromEntries(pacificDay.formatToParts(now).map(p => [p.type, Number(p.value)]));
  return new Date(Date.UTC(year, month - 1, date - daysAgo)).toISOString().slice(0, 10);
};
const clubCode = /^[A-Z]{3}$/;

// NHL Stats serves at most 100 rows per request and rejects a larger page size (PAGINATION), so ask for pages of up to
// 100 with `start` until `limit` rows (or every row) have arrived. Its default order is not stable between requests,
// so pages are sorted by player unless the caller sorts.
const BY_PLAYER = JSON.stringify([{ property:'playerId', direction:'ASC' }]), PAGE = 100;
export async function requestStats(cayenneExp, params){
  const want = Number(params.limit);
  let total, data = [];
  do {
    const url = new URL(STATS_URL);
    url.search = new URLSearchParams({ cayenneExp, isAggregate:'false', sort:BY_PLAYER, ...params,
      limit:String(Math.min(PAGE, want - data.length)), start:String(data.length) });
    const response = await fetch(url, { signal:AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`NHL Stats HTTP ${response.status}`);
    const page = await response.json();
    if (!Array.isArray(page?.data)) throw new Error('Invalid NHL Stats response');
    total = page.total;
    if (!page.data.length) break;
    data = data.concat(page.data);
  } while (data.length < Math.min(total, want));
  return { data, total };
}

async function requestGame(path){
  const response = await fetch(`${NHL_WEB}/${path}`, { signal:AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`NHL ${path} HTTP ${response.status}`);
  return response.json();
}

/* NHL Stats accepts only filters in its own canonical form and order, as NHL.com sends them (since December 2026: a
   season as a range, isRookie quoted, keys in alphabetical order), and no game-date cutoff on season totals. So the
   collector asks once for every rookie game of the season and adds them up through each day itself. */
const rookieQuery = season => `gameTypeId=2 and isRookie="1" and seasonId<=${season} and seasonId>=${season}`;
const BY_GAME = JSON.stringify([{ property:'playerId', direction:'ASC' }, { property:'gameId', direction:'ASC' }]);
const validDay = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '');
async function rookieGames(season, request){
  const result = await request(rookieQuery(season), { isGame:'true', limit:'100000', sort:BY_GAME });
  if (result.total !== result.data.length) throw new Error('Incomplete NHL rookie standings');
  const seen = new Set();
  for (const row of result.data) {
    const key = `${row.playerId}:${row.gameId}`;
    if (!Number.isInteger(row.playerId) || !Number.isInteger(row.gameId) || !row.skaterFullName || seen.has(key)
      || !validDay(String(row.gameDate || '').slice(0, 10)) || !CATEGORIES.every(stat => Number.isInteger(row[stat]) && row[stat] >= 0)) {
      throw new Error('Invalid skater in NHL rookie standings');
    }
    seen.add(key);
  }
  return result.data.map(row => ({ ...row, gameDate:String(row.gameDate).slice(0, 10) }));
}
// Each rookie's totals from his games through a day; his club and position as of his latest game by then
function totalsThrough(games, date){
  const players = new Map();
  for (const g of [...games].filter(g => g.gameDate <= date).sort((a, b) => a.gameDate.localeCompare(b.gameDate) || a.gameId - b.gameId)) {
    const row = players.get(g.playerId) || { playerId:g.playerId, goals:0, assists:0, points:0 };
    for (const stat of CATEGORIES) row[stat] += g[stat];
    Object.assign(row, { skaterFullName:g.skaterFullName, teamAbbrevs:g.teamAbbrev, positionCode:g.positionCode });
    players.set(g.playerId, row);
  }
  return [...players.values()];
}

function ranksFor(players){
  return Object.fromEntries(CATEGORIES.map(stat => {
    const counts = new Map();
    for (const player of players) counts.set(player[stat], (counts.get(player[stat]) || 0) + 1);
    const ranks = new Map();
    let rank = 1;
    for (const [total, count] of [...counts].sort((a, b) => b[0] - a[0])) {
      ranks.set(total, { total, rank, tied:count > 1 });
      rank += count;
    }
    return [stat, ranks];
  }));
}

function liveRows(prior, dayRookies, boxes){
  const players = new Map(prior.map(row => [row.playerId, { ...row }]));
  // NHL Stats identifies rookies. Today's official entries can include players debuting this evening.
  for (const row of dayRookies) {
    if (!players.has(row.playerId)) players.set(row.playerId, { ...row, goals:0, assists:0, points:0 });
  }
  // Yesterday's totals exclude every game in these boxes, including games already in today's Stats feed.
  for (const box of boxes) {
    for (const side of ['awayTeam', 'homeTeam']) {
      const team = box[side]?.abbrev, group = box.playerByGameStats?.[side];
      if (!clubCode.test(team || '') || !Array.isArray(group?.forwards) || !Array.isArray(group.defense)) {
        throw new Error(`Incomplete NHL box score ${box.id}`);
      }
      for (const line of [...group.forwards, ...group.defense]) {
        const row = players.get(line.playerId);
        if (!row) continue;
        if (!CATEGORIES.every(key => Number.isInteger(line[key]) && line[key] >= 0)) throw new Error(`Incomplete NHL stats in game ${box.id}`);
        for (const key of CATEGORIES) row[key] += line[key];
        row.teamAbbrevs = team;
        row.positionCode = line.position || row.positionCode;
      }
    }
  }
  return [...players.values()];
}

export async function collectRookies(now = new Date(), request = requestStats, { live = false, game = requestGame } = {}){
  const through = day(now, live ? 0 : 1), previousThrough = day(now, live ? 1 : 2);
  const [year, month] = through.split('-').map(Number);
  const startYear = month >= 7 ? year : year - 1;
  const season = startYear * 10000 + startYear + 1;
  let current, prior, updatedAt;
  if (live) {
    const board = await game(`score/${through}`);
    if (!Array.isArray(board?.games)) throw new Error('Invalid NHL scoreboard');
    const games = board.games.filter(g => g.gameType === 2 && g.season === season && !['PPD', 'CNCL'].includes(g.gameScheduleState));
    const started = games.filter(g => hasStarted(g.gameState));
    if (!started.length) return null;
    const [all, ...boxes] = await Promise.all([rookieGames(season, request), ...started.map(g => game(`gamecenter/${g.id}/boxscore`))]);
    const baseline = totalsThrough(all, previousThrough), rookies = all.filter(g => g.gameDate === through);
    if (boxes.some((box, i) => box?.id !== started[i].id || !hasStarted(box.gameState))) throw new Error('NHL box score is not ready');
    prior = baseline;
    current = liveRows(prior, rookies, boxes);
    if (boxes.length < games.length || boxes.some(box => !FINAL_STATES.has(box.gameState))) updatedAt = now.toISOString();
  } else {
    const all = await rookieGames(season, request);
    [current, prior] = [totalsThrough(all, through), totalsThrough(all, previousThrough)];
  }
  if (!current.length && prior.length) throw new Error('NHL rookie standings unexpectedly empty');
  const currentRanks = ranksFor(current), priorRanks = ranksFor(prior);
  const byId = new Map(prior.map(player => [player.playerId, player]));
  const players = current.map(row => {
    // the club of his latest game (after a trade, his new one)
    const team = row.teamAbbrevs || row.teamAbbrev;
    if (!clubCode.test(team || '')) throw new Error(`Missing NHL club for player ${row.playerId}`);
    const before = byId.get(row.playerId);
    const stats = Object.fromEntries(CATEGORIES.map(stat => {
      const metric = currentRanks[stat].get(row[stat]);
      return [stat, { ...metric, movement:before ? priorRanks[stat].get(before[stat]).rank - metric.rank : null }];
    }));
    return { id:row.playerId, name:row.skaterFullName, team, position:POSITIONS[row.positionCode] || '', stats };
  });
  players.sort((a, b) => a.stats.points.rank - b.stats.points.rank || a.stats.goals.rank - b.stats.goals.rank || a.name.localeCompare(b.name));
  return { season, through, previousThrough, ...(updatedAt ? { updatedAt } : {}), players };
}

export async function collectScheduledRookies(now, request = requestStats, game = requestGame){
  // GitHub can start a scheduled run hours late. Use the Pacific time at collection.
  if (Number(pacificHour.format(now)) >= 18) {
    const live = await collectRookies(now, request, { live:true, game });
    if (live) return live;
  }
  return collectRookies(now, request);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const now = new Date();
  const data = process.argv.includes('--scheduled') ? await collectScheduledRookies(now)
    : await collectRookies(now, requestStats, { live:process.argv.includes('--live') });
  if (data) {
    await writeFile(process.argv[2] || 'rookies.json', JSON.stringify(data) + '\n');
    console.log(`Generated NHL rookie standings through ${data.through} for ${data.players.length} skaters.`);
  }
}
