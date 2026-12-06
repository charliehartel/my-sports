// Rebuild the regular-season Game Center ID map: node scripts/pwhl-games.mjs
import { writeFile } from 'node:fs/promises';

const espn = 'https://site.api.espn.com/apis/site/v2/sports/hockey/pwhl';
const official = 'https://www.thepwhl.com/en/schedule';
const easternDay = new Intl.DateTimeFormat('en-CA', { timeZone:'America/New_York', dateStyle:'short' });
const teamName = name => name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '');
async function get(url){
  const response = await fetch(url, { signal:AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  return response;
}
const [page, directory] = await Promise.all([get(official).then(r => r.text()), get(espn + '/teams').then(r => r.json())]);
const schedule = new Map();
// The official site includes the league's regular-season schedule in its page data.
for (const match of page.matchAll(/\{"title":"(?:[^"\\]|\\.)*","game_id":"(\d+)","date_played":"([^"]+)","venue_name":"(?:[^"\\]|\\.)*","game_status":"(?:[^"\\]|\\.)*","home_team":\{"home_team_name":"([^"]+)".*?"visiting_team":\{"visiting_team_name":"([^"]+)"/g)) {
  const [, id, time, home, away] = match;
  const start = new Date(time);
  if (Number.isFinite(+start)) schedule.set(id, { id, start, home:teamName(home), away:teamName(away) });
}
const teams = directory.sports[0].leagues[0].teams;
const events = new Map();
for (const { team } of teams) {
  const { events:games } = await get(`${espn}/teams/${team.id}/schedule?seasontype=2`).then(r => r.json());
  for (const game of games) events.set(game.id, game);
}
if (!schedule.size || !events.size) throw new Error('A PWHL schedule was empty');
const ids = new Map(), used = new Set();
for (const [id, game] of events) {
  const comp = game.competitions[0];
  const name = side => teamName(comp.competitors.find(c => c.homeAway === side).team.displayName);
  const start = new Date(game.date), home = name('home'), away = name('away');
  const candidates = [...schedule.values()].filter(g => g.home === home && g.away === away &&
    (comp.timeValid === false ? easternDay.format(g.start) === easternDay.format(start) : +g.start === +start));
  if (candidates.length !== 1 || used.has(candidates[0].id)) throw new Error(`Could not uniquely match ESPN game ${id}`);
  ids.set(id, candidates[0].id);
  used.add(candidates[0].id);
}
if (used.size !== schedule.size) throw new Error(`Matched ${used.size} of ${schedule.size} official games`);
await writeFile(new URL('../data/pwhl-games.json', import.meta.url), JSON.stringify(Object.fromEntries([...ids].sort()), null, 2) + '\n');
console.log(`Matched ${ids.size} PWHL games`);
