import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const STATS_URL = 'https://api.nhle.com/stats/rest/en/skater/summary';
const CATEGORIES = ['goals', 'assists', 'points'];
const pacificDay = new Intl.DateTimeFormat('en-US', { year:'numeric', month:'2-digit', day:'2-digit', timeZone:'America/Los_Angeles' });
const day = (now, daysAgo) => {
  const { year, month, day:date } = Object.fromEntries(pacificDay.formatToParts(now).map(p => [p.type, Number(p.value)]));
  return new Date(Date.UTC(year, month - 1, date - daysAgo)).toISOString().slice(0, 10);
};
const clubCode = /^[A-Z]{3}$/;

async function requestStats(cayenneExp, params){
  const url = new URL(STATS_URL);
  url.search = new URLSearchParams({ cayenneExp, isAggregate:'false', ...params });
  const response = await fetch(url, { signal:AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`NHL Stats HTTP ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data?.data)) throw new Error('Invalid NHL Stats response');
  return data;
}

function skatersFrom(result){
  if (result.total !== result.data.length) throw new Error('Incomplete NHL rookie standings');
  const ids = new Set();
  for (const row of result.data) {
    if (!Number.isInteger(row.playerId) || !row.skaterFullName || ids.has(row.playerId)
      || !CATEGORIES.every(stat => Number.isInteger(row[stat]) && row[stat] >= 0)) {
      throw new Error('Invalid skater in NHL rookie standings');
    }
    ids.add(row.playerId);
  }
  return result.data;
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

export async function collectRookies(now = new Date(), request = requestStats){
  const through = day(now, 1), previousThrough = day(now, 2);
  const [year, month] = through.split('-').map(Number);
  const startYear = month >= 7 ? year : year - 1;
  const season = startYear * 10000 + startYear + 1;
  const base = `seasonId=${season} and gameTypeId=2 and isRookie=1`;
  const cutoff = date => `${base} and gameDate<="${date}"`;
  const [current, prior] = (await Promise.all([through, previousThrough].map(date =>
    request(cutoff(date), { isGame:'false', limit:'500' })))).map(skatersFrom);
  if (!current.length && prior.length) throw new Error('NHL rookie standings unexpectedly empty');
  const currentRanks = ranksFor(current), priorRanks = ranksFor(prior);
  const byId = new Map(prior.map(player => [player.playerId, player]));
  const players = await Promise.all(current.map(async row => {
    let team = row.teamAbbrevs;
    if (!clubCode.test(team || '')) {
      // The season total spans a trade. The latest game identifies the club as of this snapshot.
      const game = await request(`${cutoff(through)} and playerId=${row.playerId}`, {
        isGame:'true', limit:'1', sort:JSON.stringify([{ property:'gameDate', direction:'DESC' }]),
      });
      team = game.data[0]?.teamAbbrev;
      if (!clubCode.test(team || '')) throw new Error(`Missing NHL club for player ${row.playerId}`);
    }
    const before = byId.get(row.playerId);
    const stats = Object.fromEntries(CATEGORIES.map(stat => {
      const metric = currentRanks[stat].get(row[stat]);
      return [stat, { ...metric, movement:before ? priorRanks[stat].get(before[stat]).rank - metric.rank : null }];
    }));
    return { id:row.playerId, name:row.skaterFullName, team, stats };
  }));
  players.sort((a, b) => a.stats.points.rank - b.stats.points.rank || a.stats.goals.rank - b.stats.goals.rank || a.name.localeCompare(b.name));
  return { season, through, previousThrough, players };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = await collectRookies();
  await writeFile(process.argv[2] || 'rookies.json', JSON.stringify(data) + '\n');
}
