// Record ESPN game summaries as test fixtures: node scripts/record-fixture.mjs <league> <eventId> <name> [...more id/name pairs]
// or, for a team's latest finals: node scripts/record-fixture.mjs <league> team:<teamId> <name>[,<shootout name>]
// Keeps the parts game pages read and drops links, logos, headshots and other bulk, so fixtures stay small and stable.
import { writeFile } from 'node:fs/promises';

const SPORT = { nhl:'hockey', nfl:'football', 'college-football':'football', nba:'basketball', wnba:'basketball', mlb:'baseball', 'usa.1':'soccer', 'usa.nwsl':'soccer' };
const KEEP = ['header', 'boxscore', 'gameInfo', 'format', 'plays', 'onIce', 'drives', 'scoringPlays', 'situation', 'keyEvents', 'commentary', 'rosters'];
const DROP = new Set(['links', 'logos', 'logo', 'darkLogo', 'headshot', '$ref', 'uid', 'guid', 'wallclock', 'modified', 'flag', 'href', 'link',
  'images', 'video', 'videos', 'tickets', 'broadcasts', 'geoBroadcasts', 'venue', 'officials', 'attendance', 'odds', 'notes', 'leaders', 'record', 'records']);
const clean = o => Array.isArray(o) ? o.map(clean)
  : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o)
    .filter(([k, v]) => !DROP.has(k) && !(typeof v === 'string' && /^https?:/.test(v))).map(([k, v]) => [k, clean(v)]))
  : o;
const api = (league, path) => `https://site.api.espn.com/apis/site/v2/sports/${SPORT[league]}/${league}/${path}`;
async function json(url){
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
async function record(league, id, name){
  const s = await json(api(league, `summary?event=${id}`));
  const out = Object.fromEntries(KEEP.filter(k => s[k] != null).map(k => [k, clean(s[k])]));
  await writeFile(new URL(`../tests/fixtures/${name}.json`, import.meta.url), JSON.stringify(out) + '\n');
  const plays = out.plays?.length ?? out.drives?.previous?.reduce((sum, d) => sum + (d.plays?.length || 0), 0) ?? 0;
  console.log(`${name}: ${league} ${id} (${plays} plays)`);
}
const [league, ...rest] = process.argv.slice(2);
if (!SPORT[league] || !rest.length) throw new Error('usage: record-fixture.mjs <league> <eventId|team:id> <name> ...');
for (let i = 0; i < rest.length; i += 2) {
  const [what, names] = [rest[i], rest[i + 1]];
  if (!what.startsWith('team:')) { await record(league, what, names); continue; }
  // a team's latest final, and (hockey) its latest final decided in a shootout
  const sched = await json(api(league, `teams/${what.slice(5)}/schedule`));
  const finals = (sched.events || []).filter(e => e.competitions?.[0]?.status?.type?.completed).reverse();
  const [latest, shootoutName] = names.split(',');
  await record(league, finals[0].id, latest);
  if (shootoutName) {
    const so = finals.find(e => /SO/.test(e.competitions[0].status?.type?.shortDetail || ''));
    if (so) await record(league, so.id, shootoutName); else console.log('no shootout final this season');
  }
}
