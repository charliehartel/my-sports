/* ---------- Roster tab ----------
   A simple list: each player's name, position and years of experience, grouped by position. A name opens the
   player page (player.js), which has the photo, bio, draft, contract and stats.
   One request: the team roster (site API), through readSnapshot + cachedResponse, so a failed refresh keeps the last
   good list and the header says ESPN is delayed. College rosters stop at 100 players, so for college football the
   team's season stats (one more request) add the players ESPN leaves off. */

const ROSTER_MS = 6 * H; // rosters change slowly

// Position groups, in page order, by ESPN position abbreviation. A league without an entry has no Roster tab.
const FOOTBALL_GROUPS = [
  { label:'Quarterbacks', pos:/^QB$/ }, { label:'Running backs', pos:/^(RB|FB)$/ }, { label:'Wide receivers', pos:/^WR$/ },
  { label:'Tight ends', pos:/^TE$/ }, { label:'Offensive line', pos:/^(OT|T|G|OG|C|OL)$/ },
  { label:'Defensive line', pos:/^(DE|DT|NT|DL|EDGE)$/ }, { label:'Linebackers', pos:/^(LB|ILB|OLB|MLB)$/ },
  { label:'Defensive backs', pos:/^(CB|S|FS|SS|DB)$/ }, { label:'Specialists', pos:/^(PK|K|P|LS)$/ },
];
const BASKETBALL_GROUPS = [{ label:'Guards', pos:/^(PG|SG|G)$/ }, { label:'Forwards', pos:/^(SF|PF|F|G-F|F-G)$/ }, { label:'Centers', pos:/^(C|F-C|C-F)$/ }];
const HOCKEY_GROUPS = [{ label:'Centers', pos:/^C$/ }, { label:'Wingers', pos:/^(LW|RW|W|F)$/ }, { label:'Defense', pos:/^D$/ }, { label:'Goalies', pos:/^G$/ }];
const SOCCER_GROUPS = [{ label:'Goalkeepers', pos:/^G$/ }, { label:'Defenders', pos:/^D$/ }, { label:'Midfielders', pos:/^M$/ }, { label:'Forwards', pos:/^F$/ }];
// exp: what the third column shows. ESPN lists no experience for soccer players, so soccer shows age.
const ROSTER_SPORTS = {
  nba:{ groups:BASKETBALL_GROUPS, exp:'years' },
  wnba:{ groups:BASKETBALL_GROUPS, exp:'years' },
  nfl:{ groups:FOOTBALL_GROUPS, exp:'years' },
  'college-football':{ groups:FOOTBALL_GROUPS, exp:'class', addFromStats:true },
  nhl:{ groups:HOCKEY_GROUPS, exp:'years' },
  pwhl:{ groups:HOCKEY_GROUPS, exp:'age' },
  mlb:{ groups:[{ label:'Starting pitchers', pos:/^SP$/ }, { label:'Relief pitchers', pos:/^(RP|P|CL)$/ }, { label:'Catchers', pos:/^C$/ },
    { label:'Infielders', pos:/^(1B|2B|3B|SS|IF|UT)$/ }, { label:'Outfielders', pos:/^(LF|CF|RF|OF)$/ }, { label:'Designated hitters', pos:/^(DH|TWP)$/ }], exp:'years' },
  'usa.1':{ groups:SOCCER_GROUPS, exp:'age' },
  'usa.nwsl':{ groups:SOCCER_GROUPS, exp:'age' },
};
const hasRoster = league => !!ROSTER_SPORTS[league];
// ESPN's roster groups that are a status, not a position: these players get their own sections at the end.
const ROSTER_STATUS = { injuredReserveOrOut:'Injured reserve / out', suspended:'Suspended', practiceSquad:'Practice squad' };

const rosterCache = new Map(), rosterStatsCache = new Map();
const rosterUrl = (league, id) => `${API}/${SPORT[league]}/${league}/teams/${id}/roster`;
const rosterStatsUrl = (league, id) => `${API}/${SPORT[league]}/${league}/teams/${id}/athletes/statistics?seasontype=2`;

// ESPN lists players either flat or in groups ({ position, items }); a group's name can be a status (rosterGroup).
const rosterAthletes = data => (data?.athletes || [])
  .flatMap(a => Array.isArray(a?.items) ? a.items.map(x => ({ ...x, rosterGroup:a.position })) : [a]).filter(a => a?.id);

// The roster in the app's player shape. Pure: data in, players out.
function normalizeRoster(data){
  return rosterAthletes(data).map(a => ({
    id:String(a.id), name:a.displayName || a.fullName || '', jersey:a.jersey || '', pos:a.position?.abbreviation || '',
    years:Number.isFinite(a.experience?.years) ? a.experience.years : null, classYear:a.experience?.displayValue || '',
    age:Number.isFinite(a.age) ? a.age : null, injury:(a.injuries || [])[0]?.status || '', listStatus:ROSTER_STATUS[a.rosterGroup] || '',
  }));
}
// College football: players in the team's season stats whom the (capped) roster leaves off.
function statOnlyPlayers(data, known){
  const out = new Map();
  for (const cat of data?.results || []) for (const l of cat.leaders || []) {
    const a = l.athlete, id = String(a?.id || '');
    if (!id || known.has(id) || out.has(id)) continue;
    out.set(id, { id, name:a.displayName || a.fullName || '', jersey:a.jersey || '', pos:a.position?.abbreviation || '',
      years:null, classYear:'', age:null, injury:'', listStatus:'' });
  }
  return [...out.values()];
}
// "Rookie", "1 year", "7 years"; "Junior"; "Age 24"
function fmtExperience(p, kind){
  if (kind === 'class') return p.classYear;
  if (kind === 'age') return p.age == null ? '' : `Age ${p.age}`;
  if (p.years == null) return '';
  return p.years === 0 ? 'Rookie' : `${p.years} year${p.years === 1 ? '' : 's'}`;
}

async function loadRoster(team, active){
  const { league, id } = team, cfg = ROSTER_SPORTS[league];
  const snapshot = (cache, url, maxAge) => readSnapshot(cache, url, () => cachedResponse(cache, url, maxAge, () => getJSON(url)));
  const [data, stats] = await Promise.all([
    snapshot(rosterCache, rosterUrl(league, id), ROSTER_MS),
    cfg?.addFromStats ? snapshot(rosterStatsCache, rosterStatsUrl(league, id), ROSTER_MS).catch(() => null) : null,
  ]);
  if (!active()) return;
  const players = normalizeRoster(data.value);
  if (stats) players.push(...statOnlyPlayers(stats.value, new Set(players.map(p => p.id))));
  if (!players.length && !leagueOf(league).officialRoster) throw new Error('roster unavailable');
  team.roster = { players };
  team.rosterDelayed = !!(data.stale || stats?.stale || (cfg?.addFromStats && !stats));
}

function renderRoster(team){
  const r = team.roster, cfg = ROSTER_SPORTS[team.league];
  if (!r?.players.length || !cfg) {
    const link = leagueOf(team.league).officialRoster?.[team.id];
    const official = link ? ` <a class="plink" href="${esc(link.url)}">View the official ${esc(link.name)} roster</a>.` : '';
    return `<div class="empty">No roster available from ESPN.${official}</div>`;
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  const listed = r.players.filter(p => !p.listStatus);
  const groupOf = p => cfg.groups.find(g => g.pos.test(p.pos));
  const sections = cfg.groups.map(g => ({ label:g.label, list:listed.filter(p => groupOf(p) === g) }));
  sections.push({ label:'Other', list:listed.filter(p => !groupOf(p)) });
  for (const label of Object.values(ROSTER_STATUS)) sections.push({ label, list:r.players.filter(p => p.listStatus === label) });
  const expHead = cfg.exp === 'class' ? 'Class' : cfg.exp === 'age' ? 'Age' : 'Experience';
  const row = p => `<tr><td class="pl">${playerLink(team.league, p.id, esc(p.name))}${p.jersey ? `<span class="pos">#${esc(p.jersey)}</span>` : ''}${p.injury ? ` <span class="tagx out">${esc(p.injury)}</span>` : ''}</td>
    <td>${esc(p.pos)}</td><td>${esc(fmtExperience(p, cfg.exp))}</td></tr>`;
  const body = sections.filter(s => s.list.length).map(s => `<tr class="divider"><td colspan="3">${esc(s.label)} · ${s.list.length}</td></tr>${s.list.sort(byName).map(row).join('')}`).join('');
  return `<div class="tablewrap"><table class="roster"><thead><tr><th>Player</th><th>Pos</th><th>${expHead}</th></tr></thead><tbody>${body}</tbody></table></div>
    <div class="note">Tap a player for their page: photo, bio, draft, contract and stats.</div>`;
}
