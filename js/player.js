/* ---------- Player page ----------
   #/p/{league}/{id}: photo, bio (age, birthplace, college, experience, draft, contract), this season's key stats with
   league and team ranks, active streaks, recent games, and career stats by season. Any player name with a link opens it (playerLink).
   Data, each through readSnapshot + cachedResponse (shared requests, and a failed refresh keeps the last good answer):
   - the athlete overview (site web API): bio, draft, team and the season summary with ranks
   - the athlete's stats (site web API): every stat table by season, with career totals
   - the athlete's game log (site web API): this season's games
   - for the NBA and NFL, this season's contract (core API) */

const PLAYER_MS = 30 * 60e3;   // stats and games: refreshed on a later visit
const PLAYER_BIO_MS = 6 * H;   // contracts change rarely
const PLAYER_GAMES = 10;
const PLAYER_LIVE_MS = 30e3, PLAYER_LOG_RETRY_MS = 60e3, PLAYER_LOG_WAIT_MS = 5*60e3;
const PLAYER_STREAK_COLORS = ['good', 'focus', 'accent', 'warn', 'live', 'streak-purple'];
const WEB_API = 'https://site.web.api.espn.com/apis/common/v3/sports';
const CORE_API = 'https://sports.core.api.espn.com/v2/sports';
// ESPN lists contracts only for these leagues, and its draft records there are complete enough that a missing draft
// means undrafted. Elsewhere a missing draft shows nothing rather than a wrong claim.
const PLAYER_CONTRACTS = new Set(['nba', 'nfl']);
const PLAYER_UNDRAFTED = new Set(['nba', 'nfl']);
const PLAYER_WIN_STATS = new Set(['wins-losses', 'wins-losses-overtimeLosses']);
const PLAYER_LOWER_STATS = new Set(['avgGoalsAgainst', 'ERA', 'WHIP']);
const MLB_RATE_STATS = new Set(['avg', 'onBasePct', 'slugAvg', 'OPS', 'ERA', 'WHIP']);
const SOCCER_RANK_STATS = { totalGoals:'goals', goalAssists:'assists', totalShots:'totalShots', shotsOnTarget:'shotsOnTarget', saves:'saves' };
const WNBA_RANK_STATS = { avgPoints:'pointsPerGame', avgRebounds:'reboundsPerGame', avgAssists:'assistsPerGame', avgSteals:'stealsPerGame',
  avgBlocks:'blocksPerGame', fieldGoalPct:'fieldGoalPercentage', freeThrowPct:'FreeThrowPct', avgMinutes:'minutesPerGame' };
const CFB_RANK_STATS = new Set(['passingYards', 'rushingYards', 'receivingYards', 'passingTouchdowns', 'rushingTouchdowns',
  'receivingTouchdowns', 'receptions', 'totalTackles']);
const PLAYER_LEADER_LIMIT = 250, playerLeaderCache = new Map();

const playerCaches = { overview:new Map(), stats:new Map(), log:new Map(), contract:new Map() };
let pview = {};
let playerFrom = null, leftPlayer = null; // the page the current player was opened from, and the last player page left (set by the router)

// The player page's back link: to the page the player was tapped on, else the player's team roster.
function playerBack(league, t){
  const m = playerFrom?.match(/^#\/(g|t|l)\/([^/]+)\/?([^/]*)\/?([^/]*)/);
  if (m) {
    const tabName = { players:'player stats', teams:'team stats', standings:'standings', schedule:'schedule' };
    const label = m[1] === 'g' ? 'Game'
      : m[1] === 'l' ? `${leagueName(m[2])} ${tabName[m[3]] || 'schedule'}`
      : t && String(t.id) === m[3] ? `${t.displayName || 'Team'}${m[4] ? ` ${m[4]}` : ''}` : 'Team';
    return `<a class="back" href="${esc(playerFrom)}">← ${esc(label)}</a>`;
  }
  if (playerFrom === '#/' || playerFrom === '') return `<a class="back" href="#/">← All games</a>`;
  return t ? `<a class="back" href="#/t/${esc(league)}/${esc(t.id)}/roster">← ${esc(t.displayName || 'Team')} roster</a>` : `<a class="back" href="#/">← All games</a>`;
}

function playerLink(league, id, inner){
  if (!id || !SPORT[league]) return inner;
  return `<a class="plink" href="#/p/${esc(league)}/${esc(id)}">${inner}</a>`;
}
/* Link every player name on a page, wherever it is: name slots, insights, and ESPN's own text (play-by-play, scoring
   summary, penalties). After a page draws, its known players (everyone with an id in the data behind it: box scores,
   rosters, leaders, play participants, injury lists, stat tables) are matched by full name, and by short name ("M.
   Celebrini") when only one player has it. Text inside a link, button, form control or chart is left alone, so news
   cards and existing player links don't nest. */
function playerNameIndex(...roots){
  const ids = new Map(), seen = new Set();
  const put = (name, id) => {
    if (!ids.has(name)) ids.set(name, String(id));
    else if (ids.get(name) !== String(id)) ids.set(name, null); // two players, one name: neither, for good
  };
  const add = (name, id, full) => {
    name = String(name || '').trim();
    if (name.length < 5 && !/\./.test(name)) return;
    // a full or short name; one word only when that is the player's whole name (Artur), never a surname on its own
    if (!/\s|\./.test(name) && !full) return;
    put(name, id);
    // football play-by-play writes short names without the space: "C.McCaffrey"
    const tight = name.match(/^(\p{Lu}\p{Ll}?)\. (\S.*)$/u);
    if (tight) put(`${tight[1]}.${tight[2]}`, id);
  };
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 14 || seen.has(o)) return;
    seen.add(o);
    if (Array.isArray(o)) { for (const x of o) walk(x, depth + 1); return; }
    const a = o.athlete && typeof o.athlete === 'object' ? o.athlete
      : o.id != null && !o.abbreviation && !o.logo && !o.logos && (o.displayName || o.fullName || o.name) && (o.position || o.pos || o.jersey || o.headshot) ? o : null;
    if (a?.id != null) for (const n of [a.displayName, a.fullName, a.shortName, a.name]) add(n, a.id, n === a.displayName || n === a.fullName);
    for (const k in o) if (typeof o[k] === 'object') walk(o[k], depth + 1);
  };
  for (const r of roots) walk(r, 0);
  // a one-word name that's also part of a longer name on the page ("Felipe" and "Felipe Andrade") stays unlinked
  const words = new Set([...ids.keys()].filter(n => /\s/.test(n)).flatMap(n => n.split(/\s+/)));
  return new Map([...ids].filter(([n, id]) => id && (/\s|\./.test(n) || !words.has(n))));
}
function linkPlayerNames(root, league, index, skipId){
  if (!root || !SPORT[league] || !index?.size) return;
  const names = [...index.keys()].filter(n => index.get(n) !== String(skipId)).sort((a, b) => b.length - a.length);
  if (!names.length) return;
  const rx = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode:n =>
    n.nodeValue.length < 5 || n.parentElement.closest('a, button, select, option, textarea, svg, title, script, style, [data-nolink]')
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = [];
  for (let n; (n = walker.nextNode());) { rx.lastIndex = 0; if (rx.test(n.nodeValue)) nodes.push(n); }
  for (const n of nodes) {
    const text = n.nodeValue, frag = document.createDocumentFragment();
    let at = 0;
    rx.lastIndex = 0;
    for (let m; (m = rx.exec(text));) {
      if (m.index > at) frag.append(text.slice(at, m.index));
      const a = document.createElement('a');
      a.className = 'plink'; a.href = `#/p/${league}/${index.get(m[0])}`; a.textContent = m[0];
      frag.append(a);
      at = m.index + m[0].length;
    }
    if (at < text.length) frag.append(text.slice(at));
    n.replaceWith(frag);
  }
}
// The last good answer for a URL: shared with any request already under way, reused while fresh.
function snapshotJSON(cache, url, maxAge){
  return readSnapshot(cache, url, () => cachedResponse(cache, url, maxAge, () => getJSON(url)));
}
const playerUrl = (league, id, part = '') => `${WEB_API}/${SPORT[league]}/${league}/athletes/${id}${part}`;

// "$28M", "$950K"
function fmtMoney(n){
  if (!(n > 0)) return '';
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2).replace(/\.?0+$/, '')}M`;
  return `$${Math.round(n / 1e3)}K`;
}
// "$28M this season · 3 years left"
function fmtContract(c){
  if (!(c?.salary > 0)) return '';
  const yrs = !Number.isFinite(c.yearsRemaining) ? '' : c.yearsRemaining <= 1 ? 'final year' : `${c.yearsRemaining} years left`;
  return [`${fmtMoney(c.salary)} this season`, yrs].filter(Boolean).join(' · ');
}
// ESPN's "21/4/1998" (day/month/year) as a date
function playerDOB(s){
  const m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
}

// Pure shaping: ESPN replies in, the page's shape out.
function playerBio(league, data){
  const a = data?.athlete;
  if (!a?.id) return null;
  const dob = playerDOB(a.displayDOB);
  return {
    id:String(a.id), name:a.displayName || a.fullName || '', jersey:a.jersey || '',
    pos:a.position?.abbreviation || '', posName:a.position?.displayName || '',
    photo:safeUrl(a.headshot?.href || ''), team:a.team?.id ? a.team : null,
    age:Number.isFinite(a.age) ? a.age : null, dob,
    birthplace:a.displayBirthPlace || '', college:a.college?.name || a.college?.shortName || '',
    height:a.displayHeight || '', weight:a.displayWeight || '', experience:a.displayExperience || '',
    draft:a.displayDraft || (PLAYER_UNDRAFTED.has(league) && a.active !== false ? 'Undrafted' : ''),
    status:a.status?.type && a.status.type !== 'active' ? a.status.name || '' : '',
    injury:(a.injuries || [])[0]?.status || '',
    seasonTitle:a.statsSummary?.displayName || '',
    summary:(a.statsSummary?.statistics || []).filter(s => s.displayValue != null).map(s => ({
      name:s.name, label:s.abbreviation || s.shortDisplayName || s.name, tip:s.displayName || s.description || '', value:s.displayValue,
      raw:playerRankValue(s),
      rank:/^(tied-)?\d+(st|nd|rd|th)$/i.test(s.rankDisplayValue || '') ? s.rankDisplayValue.replace(/^tied-/i, 'T-') : '',
    })),
    seasonYear:data.season?.year || null,
  };
}

function playerRankValue(stat){
  if (Number.isFinite(stat?.value)) return stat.value;
  const value = String(stat?.value ?? stat?.displayValue ?? '').trim().replace(/,/g, '').replace(/%$/, '');
  return /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(value) ? Number(value) : null;
}
const playerRankMatch = (a, b) => a != null && b != null && Math.abs(a - b) <= Math.max(1, Math.abs(a), Math.abs(b)) * 1e-6;
function playerRankAmong(values, value, lower = false){
  const tied = values.filter(v => playerRankMatch(v, value)).length > 1;
  const better = values.filter(v => !playerRankMatch(v, value) && (lower ? v < value : v > value)).length;
  return `${tied ? 'T-' : ''}${ordinal(better + 1)}`;
}

function ranksFromTeamStats(bio, data, league, seasonType){
  const season = data?.requestedSeason;
  if (!Array.isArray(data?.results) || (data.team?.id && String(data.team.id) !== String(bio.team.id))
    || (season?.year && Number(season.year) !== Number(bio.seasonYear)) || (season?.type && Number(season.type) !== seasonType)) return [];
  const keys = bio.summary.map(s => PLAYER_WIN_STATS.has(s.name) ? 'wins' : s.name);
  const groups = data.results.map(category => {
    const players = new Map(playerRows(category).filter(p => p.id != null).map(p => [String(p.id), p.vals]));
    const own = players.get(bio.id);
    const matches = keys.map((key, i) => playerRankMatch(playerRankValue(own?.[key]), bio.summary[i].raw));
    return { category:category.name, players, own, matches, count:matches.filter(Boolean).length };
  }).filter(g => g.count).sort((a, b) => b.count - a.count);
  return keys.map((key, i) => {
    const group = groups.find(g => g.matches[i]);
    if (!group) return '';
    const value = playerRankValue(group.own[key]);
    const qualified = league === 'mlb' && MLB_RATE_STATS.has(key) && group.own.isQualified != null;
    if (qualified && playerRankValue(group.own.isQualified) !== 1) return '';
    const values = [...group.players.values()]
      .filter(p => !qualified || playerRankValue(p.isQualified) === 1)
      .map(p => playerRankValue(p[key])).filter(v => v != null);
    const lower = PLAYER_LOWER_STATS.has(key) || (group.category === 'passing' && key === 'interceptions');
    return playerRankAmong(values, value, lower);
  });
}

function playerRankSource(league, name){
  if (isSoccer(league)) return SOCCER_RANK_STATS[name];
  if (league === 'wnba') return WNBA_RANK_STATS[name];
  if (league === 'college-football' && CFB_RANK_STATS.has(name)) return name;
}
async function playerLeaderRanks(league, bio, seasonType){
  const soccer = isSoccer(league);
  const keys = bio.summary.map(s => soccer || !s.rank ? playerRankSource(league, s.name) : null);
  if (!keys.some(Boolean)) return [];
  const url = `${CORE_API}/${SPORT[league]}/leagues/${league}/seasons/${bio.seasonYear}/types/${soccer ? 1 : seasonType}/leaders?limit=${PLAYER_LEADER_LIMIT}`;
  const groups = await cachedResponse(playerLeaderCache, url, PLAYER_MS, async () => {
    const data = await getJSON(url);
    if (!Array.isArray(data?.categories)) throw new Error('Player leaderboards unavailable');
    return new Map(data.categories.map(c => [c.name, (c.leaders || []).flatMap(row => {
      const id = row.athlete?.id || row.athlete?.$ref?.match(/\/athletes\/(\d+)/)?.[1];
      const team = row.team?.id || row.team?.$ref?.match(/\/teams\/(\d+)/)?.[1];
      const value = playerRankValue(row);
      return id && value != null ? [{ id:String(id), team:String(team || ''), value }] : [];
    })]));
  });
  return keys.map((key, i) => {
    const rows = groups.get(key) || [], player = rows.find(r => r.id === bio.id);
    if (!player || !playerRankMatch(player.value, bio.summary[i].raw)) return {};
    const values = new Map(rows.map(r => [r.id, r.value]));
    const team = String(bio.team?.id || '');
    const teammates = new Map(rows.filter(r => r.team === team).map(r => [r.id, r.value]));
    const rank = peers => {
      // A truncated board can omit players tied at the cutoff. Show a rank if the tie is already visible.
      const stats = [...peers.values()];
      if (rows.length >= PLAYER_LEADER_LIMIT && playerRankMatch(rows.at(-1).value, player.value)
        && stats.filter(v => playerRankMatch(v, player.value)).length < 2) return '';
      return playerRankAmong(stats, player.value);
    };
    return { league:rank(values), team:soccer && team && player.team === team ? rank(teammates) : '' };
  });
}

async function loadPlayerRanks(p, active){
  const { league, bio } = p;
  if (!bio.summary.length || !/^\d{4}$/.test(bio.seasonYear)) return;
  const type = /post.?season|playoffs/i.test(bio.seasonTitle) ? 3 : /pre.?season|spring training/i.test(bio.seasonTitle) ? 1 : 2;
  const show = (results, apply) => results.then(ranks => {
    if (!active()) return;
    bio.summary.forEach((stat, i) => apply(stat, ranks[i]));
    $('#app').querySelectorAll('.player-stat-ranks').forEach((el, i) => { el.innerHTML = playerRankLabels(league, bio, bio.summary[i]); });
  }).catch(() => {});
  const leaderJob = show(playerLeaderRanks(league, bio, type), (stat, ranks) => {
    if (ranks?.league) stat.rank ||= ranks.league;
    if (ranks?.team) stat.teamRank ||= ranks.team;
  });
  if (isSoccer(league) || !bio.team?.id) return leaderJob;
  const base = `${API}/${SPORT[league]}/${league}/teams/${encodeURIComponent(bio.team.id)}`;
  const query = `?seasontype=${type}&season=${bio.seasonYear}`;
  const current = teamPlayerStats.get(`${base}/athletes/statistics?seasontype=${type}`);
  const warm = Number(current?.value?.requestedSeason?.year) === Number(bio.seasonYear)
    && Number(current?.value?.requestedSeason?.type) === type && Date.now() - current.at < PLAYER_MS;
  const teamJob = (warm ? Promise.resolve(current.value) : readSnapshot(teamPlayerStats, `${base}/athletes/statistics${query}`,
    () => getTeamPlayers(base, query, PLAYER_MS)).then(snap => snap.value)).then(data => ranksFromTeamStats(bio, data, league, type));
  return Promise.all([leaderJob, show(teamJob, (stat, rank) => { stat.teamRank = rank; })]);
}
// Every stat table: one row per season (newest first), plus the career totals.
function playerCareer(data){
  const teams = data?.teams || {};
  const abbr = slug => teams[slug]?.abbreviation || '';
  return (data?.categories || []).filter(c => (c.statistics || []).length).map(c => {
    const rows = [...c.statistics].sort((a, b) => (b.season?.year || 0) - (a.season?.year || 0))
      .map(s => ({ season:s.season?.displayName || String(s.season?.year || ''), team:abbr(s.teamSlug), stats:s.stats || [] }));
    // a season split across teams (a trade) also has a combined row without a team
    for (const r of rows) if (!r.team && rows.some(x => x !== r && x.season === r.season)) r.team = 'Total';
    return { title:(c.displayName || c.name || '').trim(), labels:c.labels || [], tips:c.displayNames || [], rows, totals:c.totals || null };
  });
}
// The most recent games, newest first. Preseason games only when there is nothing else.
function playerGames(data, n = PLAYER_GAMES){
  const types = data?.seasonTypes || [];
  const regular = types.filter(t => !/preseason|spring/i.test(t.displayName || ''));
  const names = data?.names || [];
  const seen = new Map();
  for (const t of regular.length ? regular : types) for (const c of t.categories || []) {
    if (c.type && c.type !== 'event') continue;
    for (const e of c.events || []) if (!seen.has(String(e.eventId))) seen.set(String(e.eventId), e);
  }
  const games = [...seen].map(([id, x]) => {
    const e = data.events?.[id];
    if (!e) return null;
    const stats = x.stats || [], status = e.status?.type || e.status;
    return { id, date:new Date(e.gameDate), at:e.atVs || '', opp:e.opponent?.abbreviation || e.opponent?.displayName || '',
      oppId:e.opponent?.id || '', result:e.gameResult || '', score:e.score || '', stats,
      st:Object.fromEntries(names.map((name, i) => [name, stats[i]])),
      played:!x.didNotPlay && !e.didNotPlay && stats.some(v => v != null && v !== '' && v !== '-'),
      live:status?.state === 'in',
      final:status?.state ? status.state === 'post' : status?.completed ?? !!e.gameResult };
  }).filter(g => g && !isNaN(g.date));
  return { names, labels:data?.labels || [], tips:data?.displayNames || [], competitive:regular.length > 0,
    games:games.sort((a, b) => b.date - a.date).slice(0, n) };
}

// ESPN's box score omits some game-log columns and uses alternate keys for a few others.
const PLAYER_BOX_ALIASES = { rebounds:'totalRebounds', timeOnIce:'timeOnIcePerGame', 'fullInnings.partInnings':'innings' };
function playerBoxStats(league, summary, teamId, id, log){
  const fields = new Map();
  const put = (key, label, value) => {
    if (key && value != null && !/^\s*(?:--?|—)?\s*$/.test(value) && !fields.has(key)) fields.set(key, { label:label || key, value });
  };
  const sameTeam = t => String(t.team?.id) === String(teamId);
  if (isSoccer(league)) {
    const player = summary.rosters?.find(sameTeam)?.roster?.find(r => String(r.athlete?.id) === id);
    if (player?.starter || player?.subbedIn) for (const stat of player.stats || []) put(stat.name, stat.abbreviation, stat.displayValue ?? stat.value);
  } else {
    const groups = summary.boxscore?.players?.find(sameTeam)?.statistics || [];
    const pitching = log.names.includes('innings');
    const passing = log.names.includes('passingYards') || log.names.includes('passingAttempts');
    const baseballGroup = pitching ? 'pitching' : log.names.includes('atBats') ? 'batting' : '';
    for (const group of groups) {
      if (league === 'mlb' && ((baseballGroup && group.type !== baseballGroup) || (!baseballGroup && fields.size))) continue;
      const player = group.athletes?.find(a => String(a.athlete?.id) === id);
      if (!player?.stats?.length || player.didNotPlay) continue;
      const vals = Object.fromEntries((group.keys || []).map((key, i) => [key, player.stats[i]]));
      const some = keys => keys.some(key => parseFloat(vals[key]) > 0);
      if (fam(league) === 'nba' && vals.minutes != null && !some(['minutes', 'points', 'rebounds', 'assists', 'blocks', 'steals', 'fouls'])
        && !/^0+:0*[1-9]\d*$/.test(vals.minutes)) continue;
      if (league === 'nhl' && /^0+(?::0+)?$/.test(vals.timeOnIce) && !some(['goals', 'assists', 'penaltyMinutes'])) continue;
      if (league === 'mlb' && !some(['atBats', 'walks', 'runs', 'hits', 'pitches', 'fullInnings.partInnings'])
        && !player.atBats?.length) continue;
      (group.keys || []).forEach((key, i) => {
        const value = player.stats[i];
        if (fam(league) === 'nfl' && key === 'interceptions' && log.names.length && (group.name === 'passing') !== passing) return;
        put(PLAYER_BOX_ALIASES[key] || key, group.labels?.[i], value);
        const pair = key === 'completions/passingAttempts' ? ['completions', 'passingAttempts', 'CMP', 'ATT']
          : key === 'sacks-sackYardsLost' && passing ? ['sacks', 'sackYardsLost', 'SACK', 'YDSL'] : null;
        const split = String(value ?? '').match(/^(\d+)[/-](\d+)$/);
        if (pair && split) { put(pair[0], pair[2], split[1]); put(pair[1], pair[3], split[2]); }
      });
    }
  }
  const count = key => /^\d+$/.test(fields.get(key)?.value) ? Number(fields.get(key).value) : null;
  const pctFrom = (key, label, made, attempts) => {
    if (made != null && attempts > 0) put(key, label, (made / attempts * 100).toFixed(1));
  };
  if (league === 'nhl') {
    const goals = count('goals'), assists = count('assists');
    if (goals != null && assists != null) put('points', 'PTS', goals + assists);
    pctFrom('shootingPct', 'SPCT', goals, count('shotsTotal'));
  } else if (fam(league) === 'nba') {
    for (const [pair, key, label] of [['fieldGoalsMade-fieldGoalsAttempted', 'fieldGoalPct', 'FG%'],
      ['threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'threePointPct', '3P%'],
      ['freeThrowsMade-freeThrowsAttempted', 'freeThrowPct', 'FT%']]) {
      const split = String(fields.get(pair)?.value ?? '').match(/^(\d+)[/-](\d+)$/);
      if (split) pctFrom(key, label, Number(split[1]), Number(split[2]));
    }
  } else if (fam(league) === 'nfl') pctFrom('completionPct', 'CMP%', count('completions'), count('passingAttempts'));
  return fields;
}

function playerCurrentRow(p, summary, id, live){
  const comp = summary.header?.competitions?.[0];
  const team = comp?.competitors?.find(c => String(c.team?.id) === String(p.bio.team?.id));
  const opponent = comp?.competitors?.find(c => c !== team);
  const date = new Date(comp?.date);
  if (!team || !opponent || !Number.isFinite(+date) || p.log.labels.length && !p.log.names.length) return null;
  const fields = playerBoxStats(p.league, summary, team.team.id, p.id, p.log);
  const names = p.log.names.length ? p.log.names : [...fields.keys()];
  const labels = p.log.labels.length ? p.log.labels : names.map(key => fields.get(key)?.label || key);
  const stats = labels.map((_, i) => fields.get(names[i])?.value ?? null);
  if (!stats.some(v => v != null)) return null;
  const own = scoreOf(team.score), other = scoreOf(opponent.score);
  const result = live ? '' : team.winner ? 'W' : opponent.winner ? 'L' : +own === +other ? 'T' : +own > +other ? 'W' : 'L';
  return { id, date, at:team.homeAway === 'home' ? 'vs' : '@', opp:opponent.team?.abbreviation || opponent.team?.shortDisplayName || '',
    score:own != null && other != null ? `${own}–${other}` : '', result, live, detail:comp.status?.type?.shortDetail, labels, names, stats };
}

function updatePlayerLog(p){
  const host = $('#player-games');
  const offset = host.querySelector('.tablewrap')?.scrollLeft || 0;
  host.innerHTML = playerLogMarkup(p);
  const table = host.querySelector('.tablewrap');
  if (offset && table) table.scrollLeft = offset;
}

async function finishPlayerGame(p, active, id, until){
  if (!active() || document.hidden) return;
  const log = await snapshotJSON(playerCaches.log, playerUrl(p.league, p.id, '/gamelog'), 0).catch(() => null);
  if (!active()) return;
  const official = log && playerGames(log.value, Infinity);
  if (official?.games.some(game => game.id === id && game.final)) {
    p.log = official;
    p.currentGame = null;
    updatePlayerLog(p);
    refreshPlayerGame(p, active);
  } else if (Date.now() < until) {
    schedule(() => finishPlayerGame(p, active, id, until), PLAYER_LOG_RETRY_MS);
  } else refreshPlayerGame(p, active);
}

const playerGamePending = status => status?.state === 'pre' && !/cancel|postpon|abandon|suspend/i.test(status.name || status.description || '');
async function refreshPlayerGame(p, active, id){
  if (!active() || document.hidden || !p.bio.team?.id) return;
  const { league } = p;
  id ||= p.currentGame?.live ? p.currentGame.id : null;
  const refresh = () => refreshPlayerGame(p, active, id);
  try {
    if (!id) {
      const board = await leagueScoreboard(league, PLAYER_LIVE_MS);
      if (!active()) return;
      const teams = board.events.map(event => ({ event, comp:event.competitions?.[0] }))
        .filter(({ event, comp }) => String(event.id) !== p.finishedGame
          && comp?.competitors?.some(c => String(c.team?.id) === String(p.bio.team.id)));
      const status = ({ event, comp }) => (comp.status || event.status)?.type;
      const live = teams.find(e => status(e)?.state === 'in'
        && !p.log.games.some(game => game.id === String(e.event.id) && game.final));
      id = live?.event.id;
      if (!id) {
        const now = Date.now();
        const next = Math.min(...teams.filter(e => playerGamePending(status(e)))
          .map(({ event }) => Date.parse(event.date)).filter(date => date > now - H));
        if (Number.isFinite(next)) schedule(refresh, Math.max(PLAYER_LIVE_MS, next - now));
        return;
      }
    }
    id = String(id);
    const summary = await gameSummary(league, id);
    if (!active()) return;
    const comp = summary.header?.competitions?.[0], status = comp?.status?.type;
    const home = comp?.competitors?.find(c => c.homeAway === 'home'), away = comp?.competitors?.find(c => c.homeAway === 'away');
    const live = status?.state === 'in', final = isConfirmedFinal(status, home, away);
    if (!status || playerGamePending(status)) {
      schedule(refresh, PLAYER_LIVE_MS);
      return;
    }
    const logged = p.log.games.some(game => game.id === id && game.final);
    const previous = p.currentGame?.id === id ? p.currentGame : null;
    const row = (live || final && !logged) ? playerCurrentRow(p, summary, id, live) : null;
    const next = row || (live ? previous : null);
    if (JSON.stringify(next) !== JSON.stringify(p.currentGame ?? null)) {
      p.currentGame = next;
      updatePlayerLog(p);
    }
    if (live) schedule(refresh, PLAYER_LIVE_MS);
    else if (final) {
      p.finishedGame = id;
      if (!logged) {
        p.finalLogUntil = Date.now() + (row || previous ? PLAYER_LOG_WAIT_MS : 0);
        finishPlayerGame(p, active, id, p.finalLogUntil);
      } else refreshPlayerGame(p, active);
    }
  } catch {
    if (active()) schedule(refresh, PLAYER_LOG_RETRY_MS);
  }
}

function playerLogStreaks(league, log){
  if (!log.competitive) return [];
  const has = stat => log.names.includes(stat);
  const games = log.games.filter(g => g.played && g.final && g.date <= Date.now()
    && !(league === 'nhl' && /^0+(?::0+)?$/.test(g.st.timeOnIcePerGame)));
  const streaks = [];
  const add = (appearances, runs) => {
    for (const run of runs) {
      if (!(run.n > 0) || streaks.some(s => s.text === run.text)) continue;
      const rows = appearances.slice(0, run.n);
      if (run.kind === 'noInt' && rows.some(g => !/^\d+$/.test(g.st.interceptions))) continue;
      streaks.push({ ...run, ids:rows.map(g => g.id) });
    }
  };
  const addRole = (role, appearances = games) => add(pxStreakAppearances(appearances, role), pxStreakRows(appearances, { role }));
  if (league === 'nhl') {
    if (has('gameStarted')) {
      const starts = games.filter(g => Number(g.st.gameStarted) === 1).map(g => {
        const win = g.st.wins;
        const result = /^[01]$/.test(win) ? (Number(win) ? 'W' : '') : g.result;
        return { ...g, result };
      });
      add(starts, nhlStreaksFor(starts, true));
    } else add(games, nhlStreaksFor(games, false));
  } else if (isSoccer(league)) {
    const matches = games.map(g => ({ goals:PX_N(g, 'totalGoals'), assists:PX_N(g, 'goalAssists') }));
    add(games, soccerAppearanceStreaks(matches));
  } else if (league === 'mlb') {
    if (has('innings')) {
      // A recorded 0.0 innings can still be an outing, even when pitch and batter counts are absent.
      const outings = games.filter(g => num(g.st.innings) != null || PX_N(g, 'battersFaced') > 0 || PX_N(g, 'pitches') > 0);
      add(outings, pitchingStreaks(outings));
    }
    if (has('atBats')) addRole('bat');
  } else if (fam(league) === 'nba') addRole('ball');
  else if (fam(league) === 'nfl') {
    if (has('passingAttempts')) addRole('qb', games.filter(g => PX_N(g, 'passingAttempts') > 0));
    if (has('rushingYards')) addRole('rb');
    if (has('receivingYards')) addRole('wr');
    if (has('sacks') && !has('passingAttempts')) addRole('def');
  }
  return streaks.sort((a, b) => b.hot - a.hot || b.n - a.n);
}

async function showPlayer(league, id){
  const active = beginPageLoad();
  const fresh = pview.league !== league || pview.id !== id;
  const p = pview = fresh ? { league, id } : pview;
  if (!p.bio) $('#app').innerHTML = `<a class="back" href="#/">← All games</a><div class="loading">Loading player…</div>`;
  try {
    const optional = r => r.catch(() => null);
    const overview = snapshotJSON(playerCaches.overview, playerUrl(league, id), PLAYER_MS);
    const contract = PLAYER_CONTRACTS.has(league) ? optional(overview.then(o => {
      const year = o.value?.season?.year;
      if (!year) return null;
      return snapshotJSON(playerCaches.contract, `${CORE_API}/${SPORT[league]}/leagues/${league}/athletes/${id}/contracts/${year}`, PLAYER_BIO_MS);
    })) : null;
    const logAge = p.currentGame && !p.currentGame.live ? 0 : PLAYER_MS;
    const [ov, stats, log, deal] = await Promise.all([overview, optional(snapshotJSON(playerCaches.stats, playerUrl(league, id, '/stats'), PLAYER_MS)),
      optional(snapshotJSON(playerCaches.log, playerUrl(league, id, '/gamelog'), logAge)), contract]);
    if (!active()) return;
    const bio = playerBio(league, ov.value);
    if (!bio) throw new Error('player unavailable');
    Object.assign(p, { bio, career:playerCareer(stats?.value), log:playerGames(log?.value, Infinity),
      contract:deal?.value?.active !== false ? fmtContract(deal?.value) : '' });
    if (p.currentGame && p.log.games.some(game => game.id === p.currentGame.id && game.final)) p.currentGame = null;
    renderPlayer();
    loadPlayerRanks(p, active);
    if (p.currentGame && !p.currentGame.live && Date.now() < p.finalLogUntil) {
      const { id:gameId } = p.currentGame, until = p.finalLogUntil;
      schedule(() => finishPlayerGame(p, active, gameId, until), PLAYER_LOG_RETRY_MS);
    } else refreshPlayerGame(p, active);
    // the bio is required; stats and games show what loaded, and a stale or missing part says ESPN is delayed
    if (ov.stale || !stats || stats.stale || !log || log.stale) $('#updated').textContent = 'ESPN updates delayed';
    else setUpdated();
  } catch (e) {
    if (!active()) return;
    $('#app').innerHTML = `<a class="back" href="#/">← All games</a><div class="err">Couldn't load this player (${esc(e.message)}). Pull to refresh or tap ↻.</div>`;
  }
}

function statTable(labels, tips, rows, first, columnAttrs = []){
  const head = `<tr><th>${esc(first)}</th>${labels.map((l, i) => `<th${columnAttrs[i] || ''} title="${esc(tips[i] || '')}">${esc(l)}</th>`).join('')}</tr>`;
  return `<div class="tablewrap"><table class="pstats"><thead>${head}</thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function renderPlayerLog(league, official, current){
  const log = current ? { ...official, labels:current.labels, names:current.names,
    games:official.games.filter(game => game.id !== current.id) } : official;
  if (!log.games.length && !current) return '';
  const streaks = playerLogStreaks(league, log).map((run, i) => ({ ...run, color:PLAYER_STREAK_COLORS[i % PLAYER_STREAK_COLORS.length] }));
  const marked = new Set(streaks.flatMap(run => run.ids));
  // Keep the recent log compact, but show the complete run when it extends beyond ten rows.
  const games = log.games.slice(0, Math.max(PLAYER_GAMES, log.games.findLastIndex(g => marked.has(g.id)) + 1));
  const belongs = (run, game, stat) => run.ids.includes(game.id) && (run.min == null || PX_N(game, stat) >= run.min);
  const columns = log.labels.map((_, i) => {
    const stat = log.names[i];
    // Match the column used by the game-log stat lookup if ESPN repeats a stat key.
    return log.names.lastIndexOf(stat) === i ? streaks.filter(run => run.stats?.includes(stat)
      && games.some(game => belongs(run, game, stat))) : [];
  });
  const columnAttrs = columns.map(runs => runs.length ? ` class="streak-stat" style="--streak-count:${runs.length}"` : '');
  const box = log.games.length ? `<section class="box player-streaks" aria-labelledby="player-streaks-heading"><h2 id="player-streaks-heading">Active streaks</h2>
    ${streaks.length ? `<ul>${streaks.map(run => `<li><span class="streak-key" aria-hidden="true" style="--streak-color:var(--${run.color})"></span>${esc(run.text)}</li>`).join('')}</ul>`
      : '<div class="small">No active streaks in this game log.</div>'}</section>` : '';
  const statCell = (game, i) => {
    const value = esc(game.stats[i] ?? (game === current ? '—' : '')), runs = columns[i], key = log.names[i];
    if (!runs.length) return `<td>${value}</td>`;
    const active = runs.filter(run => belongs(run, game, key));
    const tracks = active.length ? `<span class="streak-tracks" aria-hidden="true">${runs.map(run => {
      if (!active.includes(run)) return '<span></span>';
      const ends = `${run.ids[0] === game.id ? ' newest' : ''}${run.ids.at(-1) === game.id ? ' oldest' : ''}`;
      return `<span class="streak-track${ends}" title="${esc(run.text)}" style="--streak-color:var(--${run.color})"></span>`;
    }).join('')}</span>` : '';
    return `<td${columnAttrs[i]}>${tracks}${value}
      ${active.length ? `<span class="visually-hidden">Streaks: ${esc(active.map(run => run.text).join(', '))}</span>` : ''}</td>`;
  };
  const rows = (current ? [current, ...games] : games).map(g => `<tr${g.live ? ' class="player-live-game"' : ''}><td class="pl"><a class="plink" href="#/g/${esc(league)}/${esc(g.id)}">${esc(shortDate(g.date))} ${esc(g.at)} ${esc(g.opp)}</a>
    ${g.live ? `<span class="wl player-live-label" title="${esc(g.detail || '')}">Live</span>` : `<span class="wl ${esc(g.result)}">${esc(g.result)}</span>`}
    <span class="pos">${esc(g.score)}</span></td>
    ${log.labels.map((_, i) => statCell(g, i)).join('')}</tr>`);
  return `${box}<section class="player-game-log"><h2 class="sec">${current ? 'Game log' : `Last ${games.length} games`}</h2>
    ${statTable(log.labels, log.tips, rows, 'Game', columnAttrs)}</section>`;
}

function playerLogMarkup(p){
  return renderPlayerLog(p.league, p.log, p.currentGame)
    || (!p.bio.summary.length && !p.career.length ? '<div class="empty">No stats for this player yet.</div>' : '');
}

function renderPlayer(){
  const { league, bio:b, career, contract } = pview;
  const t = b.team, color = hexColor(t?.color) || 'var(--accent)';
  document.title = `${b.name} · ${APP_NAME}`;
  const back = playerBack(league, t);
  const meta = [b.jersey ? `#${b.jersey}` : '', b.posName || b.pos].filter(Boolean).join(' · ');
  const facts = [
    ['Age', b.age != null ? `${b.age}${b.dob ? ` (born ${b.dob.toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' })})` : ''}` : ''],
    ['Height / weight', [b.height, b.weight].filter(Boolean).join(', ')],
    ['Birthplace', b.birthplace],
    ['College', b.college],
    ['Experience', b.experience],
    ['Draft', b.draft],
    ['Contract', contract],
  ].filter(([, v]) => v);
  const summary = b.summary.length ? `<section><h2 class="sec">${esc(b.seasonTitle || 'This season')}</h2><div class="tiles">${b.summary.map(s => `<div class="tile" title="${esc(s.tip)}">
      <div class="tv num">${esc(s.value)}</div><div class="tl">${esc(s.label)}</div>
      <div class="player-stat-ranks">${playerRankLabels(league, b, s)}</div></div>`).join('')}</div></section>` : '';
  // the first career table is open; the rest (totals, advanced, postseason) are one tap away
  const careerHtml = career.map((c, i) => `${i ? `<details class="drive acc pmore"><summary><div class="res">${esc(c.title)}</div><span class="small">${c.rows.length} season${c.rows.length === 1 ? '' : 's'}</span></summary>` : `<section><h2 class="sec">${esc(c.title)}</h2>`}${statTable(c.labels, c.tips, [
      ...c.rows.map(r => `<tr><td class="pl">${esc(r.season)}${r.team ? `<span class="pos">${esc(r.team)}</span>` : ''}</td>${c.labels.map((_, i) => `<td>${esc(r.stats[i] ?? '')}</td>`).join('')}</tr>`),
      c.totals ? `<tr class="total"><td>Career</td>${c.labels.map((_, i) => `<td>${esc(c.totals[i] ?? '')}</td>`).join('')}</tr>` : '',
    ], 'Season')}${i ? '</details>' : '</section>'}`).join('');
  $('#app').innerHTML = `${back}
    <div class="team-hero player-hero" style="--tc:${color}">
      ${b.photo ? `<img class="pphoto" src="${esc(b.photo)}" alt="" onerror="this.removeAttribute('src')">` : `<span class="pphoto ph">${esc((b.name.match(/\b\w/g) || []).slice(0, 2).join(''))}</span>`}
      <div><div class="tname">${esc(b.name)}</div>
      <div class="small">${esc(meta)}${t ? ` · ${teamLink(league, t, esc(t.displayName || t.abbreviation))}` : ''}</div>
      ${b.injury || b.status ? `<span class="tagx out">${esc(b.injury || b.status)}</span>` : ''}</div>
    </div>
    ${facts.length ? `<dl class="kv pfacts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
    ${summary}<div id="player-games">${playerLogMarkup(pview)}</div>${careerHtml}`;
}

function playerRankLabels(league, bio, stat){
  const win = PLAYER_WIN_STATS.has(stat.name) ? ' by wins' : '';
  const label = (scope, name, rank) => `<div title="${esc(`${name} rank${win}${rank ? '' : ' unavailable'}`)}">
    <span>${esc(scope)}</span><strong${rank ? ' class="rk"' : ''}>${esc(rank || '—')}</strong></div>`;
  return label(leagueLabel(league), leagueLabel(league), stat.rank)
    + label(bio.team?.abbreviation || 'Team', bio.team?.displayName || 'Team', stat.teamRank);
}
