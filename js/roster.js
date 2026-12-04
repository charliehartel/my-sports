/* ---------- Roster tab ----------
   Every player with a photo, the stats that matter most for the sport, and a bio line: age, birthplace,
   college, draft position and current contract.
   Data, all through cachedResponse:
   - the team roster (site API): photo, age, birthplace, college, and for the NBA and NFL the current contract
   - the team's player season stats (site API): the stat line on each card
   - each player's athlete record (core API): draft year, round and pick, and the drafting team; loaded a few at a
     time after the page is drawn, then the page redraws
   Per-sport differences live in ROSTER_SPORTS. A league without an entry has no Roster tab. */

const ROSTER_MS = 6 * H;               // rosters, bios and contracts change slowly
const ROSTER_STATS_MS = 30 * 60e3;     // season stats: refreshed on a later visit
const ROSTER_DETAIL_CONCURRENCY = 6;   // athlete records requested at once
const CORE = 'https://sports.core.api.espn.com/v2/sports';

// stats: [stat name, label, format]; the first is how the roster is ordered (most first).
// groups: how players are grouped on the page; by ESPN position abbreviation.
// contracts: ESPN lists current contracts for this league.
// undraftedWhenMissing: ESPN's draft records are complete enough that a missing one means undrafted (spot-checked for
//   the NBA: every player without one was undrafted). Elsewhere a missing draft shows nothing rather than a wrong claim.
const ROSTER_SPORTS = {
  nba: {
    stats: [['avgMinutes', 'MIN', 1], ['avgPoints', 'PTS', 1], ['avgRebounds', 'REB', 1], ['avgAssists', 'AST', 1],
            ['fieldGoalPct', 'FG%', 1], ['threePointFieldGoalPct', '3P%', 1]],
    groups: [{ label:'Guards', pos:/^(PG|SG|G)$/ }, { label:'Forwards', pos:/^(SF|PF|F|G-F|F-G)$/ }, { label:'Centers', pos:/^(C|F-C|C-F)$/ }],
    contracts: true, undraftedWhenMissing: true,
  },
};
const hasRoster = league => !!ROSTER_SPORTS[league];

const rosterCache = new Map(), rosterStatsCache = new Map(), athleteCache = new Map(), coreTeamCache = new Map();
const rosterUrl = (league, id) => `${API}/${SPORT[league]}/${league}/teams/${id}/roster`;
const rosterStatsUrl = (league, id) => `${API}/${SPORT[league]}/${league}/teams/${id}/athletes/statistics`;
const coreAthleteUrl = (league, id) => `${CORE}/${SPORT[league]}/leagues/${league}/athletes/${id}`;
const httpsRef = ref => typeof ref === 'string' ? ref.replace(/^http:/, 'https:') : '';

// ESPN lists players either flat or in position groups ({ position, items }).
const rosterAthletes = data => (data?.athletes || []).flatMap(a => Array.isArray(a?.items) ? a.items : [a]).filter(a => a?.id);

// The roster's athletes in the app's player shape. Pure: data in, players out.
function normalizeRoster(league, data){
  return rosterAthletes(data).map(a => {
    const bp = a.birthPlace || {};
    const c = a.contract;
    return {
      id:String(a.id),
      name:a.displayName || a.fullName || '',
      jersey:a.jersey || '',
      pos:a.position?.abbreviation || '',
      posName:a.position?.displayName || '',
      photo:safeUrl(a.headshot?.href || ''),
      age:Number.isFinite(a.age) ? a.age : null,
      birthplace:[bp.city, bp.state || (bp.country && bp.country !== 'USA' ? bp.country : '')].filter(Boolean).join(', '),
      college:a.college?.shortName || a.college?.name || '',
      height:a.displayHeight || '', weight:a.displayWeight || '',
      experience:Number.isFinite(a.experience?.years) ? a.experience.years : null,
      injury:(a.injuries || [])[0]?.status || '',
      contract:ROSTER_SPORTS[league]?.contracts && c?.salary > 0 && c.active !== false
        ? { salary:c.salary, years:Number.isFinite(c.yearsRemaining) ? c.yearsRemaining : null, season:c.season?.year || null } : null,
    };
  });
}

// Player id → { stat name: { value, display } } from the team's athletes/statistics reply.
function rosterStatIndex(data){
  const out = {};
  for (const cat of data?.results || []) for (const l of cat.leaders || []) {
    const id = String(l.athlete?.id || '');
    if (!id) continue;
    const s = out[id] ||= {};
    for (const g of l.statistics || []) for (const x of g.stats || []) if (!(x.name in s)) s[x.name] = { value:x.value, display:x.displayValue };
  }
  return out;
}

// "$28.0M", "$950K"
function fmtMoney(n){
  if (!(n > 0)) return '';
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, '')}M`;
  return `$${Math.round(n / 1e3)}K`;
}
// "$28M this season · 3 years left"
function fmtContract(c){
  if (!c) return '';
  const yrs = c.years == null ? '' : c.years <= 1 ? 'final year' : `${c.years} years left`;
  return [`${fmtMoney(c.salary)} this season`, yrs].filter(Boolean).join(' · ');
}
// "Drafted 2017 · Rd 1, Pick 22 by BKN"; "Undrafted"
function fmtDraft(d){
  if (!d) return '';
  if (d.undrafted) return 'Undrafted';
  return `Drafted ${d.year} · Rd ${d.round}, Pick ${d.pick}${d.team ? ` by ${d.team}` : ''}`;
}

async function loadRoster(team, active){
  const { league, id } = team;
  const [data, stats] = await Promise.all([
    cachedResponse(rosterCache, rosterUrl(league, id), ROSTER_MS, () => getJSON(rosterUrl(league, id))),
    cachedResponse(rosterStatsCache, rosterStatsUrl(league, id), ROSTER_STATS_MS, () => getJSON(rosterStatsUrl(league, id))).catch(() => null),
  ]);
  if (!active()) return;
  team.roster = { players:normalizeRoster(league, data), stats:rosterStatIndex(stats), drafts:team.roster?.drafts || {} };
  if (!team.roster.players.length) throw new Error('roster unavailable');
  loadRosterDrafts(team, active); // after the first draw; redraws as records arrive
}

// Draft details from each player's athlete record, a few at a time. The drafting team comes from its core record (cached).
async function loadRosterDrafts(team, active){
  const r = team.roster, league = team.league;
  const todo = r.players.filter(p => !(p.id in r.drafts));
  let redraw = null;
  const changed = () => {
    if (redraw) return;
    redraw = setTimeout(() => { redraw = null; if (active() && tview.tab === 'roster') renderTeam(); }, 150);
  };
  const work = async p => {
    try {
      const a = await cachedResponse(athleteCache, coreAthleteUrl(league, p.id), ROSTER_MS, () => getJSON(coreAthleteUrl(league, p.id)));
      const d = a?.draft;
      let draft = null;
      if (d?.year && d.round && d.selection) {
        const ref = httpsRef(d.team?.$ref);
        const t = ref ? await cachedResponse(coreTeamCache, ref, 24*H, () => getJSON(ref)).catch(() => null) : null;
        draft = { year:d.year, round:d.round, pick:d.selection, team:t?.abbreviation || '' };
      } else if (a && ROSTER_SPORTS[league]?.undraftedWhenMissing) draft = { undrafted:true };
      r.drafts[p.id] = draft;
    } catch {
      r.drafts[p.id] = null; // shown without a draft line
    }
    if (active()) changed();
  };
  const queue = [...todo];
  await Promise.all(Array.from({ length:Math.min(ROSTER_DETAIL_CONCURRENCY, queue.length) }, async () => {
    while (queue.length) { if (!active()) return; await work(queue.shift()); }
  }));
}

function rosterCard(p, cfg, stats, draft, loadingDraft){
  const s = stats || {};
  const line = cfg.stats.filter(([k]) => s[k]?.display != null).map(([k, label]) => `<span><b>${esc(s[k].display)}</b> ${esc(label)}</span>`).join('');
  const facts = [
    p.age != null ? `Age ${p.age}` : '',
    p.birthplace ? `From ${p.birthplace}` : '',
    p.college ? p.college : '',
  ].filter(Boolean);
  const drafted = loadingDraft ? '' : fmtDraft(draft);
  const contract = fmtContract(p.contract);
  return `<div class="rcard">
    ${p.photo ? `<img class="rphoto" src="${esc(p.photo)}" alt="" loading="lazy">` : `<span class="rphoto ph">${esc((p.name.match(/\b\w/g) || []).slice(0, 2).join(''))}</span>`}
    <div class="rbody">
      <div class="rname">${esc(p.name)}<span class="rmeta">${esc([p.jersey ? '#' + p.jersey : '', p.pos].filter(Boolean).join(' · '))}</span>${p.injury ? `<span class="tagx out">${esc(p.injury)}</span>` : ''}</div>
      ${line ? `<div class="rstats">${line}</div>` : ''}
      ${facts.length ? `<div class="rfacts">${esc(facts.join(' · '))}</div>` : ''}
      ${drafted || loadingDraft ? `<div class="rdraft${loadingDraft ? ' rload' : ''}">${loadingDraft ? 'Draft…' : esc(drafted)}</div>` : ''}
      ${contract ? `<div class="rcontract">${esc(contract)}</div>` : ''}
    </div></div>`;
}

function renderRoster(){
  const r = tview.roster, cfg = ROSTER_SPORTS[tview.league];
  if (!r || !cfg) return `<div class="empty">No roster available.</div>`;
  const [sortKey] = cfg.stats[0];
  const val = p => r.stats[p.id]?.[sortKey]?.value ?? -1;
  const players = [...r.players].sort((a, b) => val(b) - val(a) || a.name.localeCompare(b.name));
  const groups = cfg.groups.map(g => ({ label:g.label, list:players.filter(p => g.pos.test(p.pos)) }));
  const rest = players.filter(p => !cfg.groups.some(g => g.pos.test(p.pos)));
  if (rest.length) groups.push({ label:'Other', list:rest });
  const card = p => rosterCard(p, cfg, r.stats[p.id], r.drafts[p.id], !(p.id in r.drafts));
  const withContracts = cfg.contracts && r.players.some(p => p.contract);
  return groups.filter(g => g.list.length).map(g => `<section><h2 class="sec">${esc(g.label)} <span class="count">${g.list.length}</span></h2>
      <div class="rgrid">${g.list.map(card).join('')}</div></section>`).join('')
    + `<div class="note">Ordered by ${esc(cfg.stats[0][1])} per game. Stats are this season's.${withContracts ? ' Contracts show this season\'s salary and the years left, as ESPN lists them.' : ''}</div>`;
}
