/* ---------- PWHL Game Center ---------- */
const PWHL_FEED = 'https://lscluster.hockeytech.com/feed/index.php';
// Public read-only key used by the league's own Game Center.
const PWHL_PUBLIC_KEY = '446521baf8c38984';
const PWHL_DETAILS_MS = 30e3, PWHL_FINAL_WAIT_MS = 2*60e3;
const pwhlGameIds = new Map();

function pwhlFeed(id, view){
  if (!/^\d+$/.test(id) || !['gameSummary', 'gameCenterPlayByPlay'].includes(view)) {
    return Promise.reject(new Error('Invalid PWHL feed request'));
  }
  const summary = view === 'gameSummary';
  const callback = summary ? '_6' : '_8';
  const query = new URLSearchParams({ feed:'statviewfeed', view, game_id:id, key:PWHL_PUBLIC_KEY });
  if (summary) query.set('site_id', '0');
  for (const [key, value] of Object.entries({ client_code:'pwhl', lang:'en', league_id:'', callback:'angular.callbacks.' + callback })) {
    query.set(key, value);
  }
  const url = PWHL_FEED + '?' + query;
  // HockeyTech serves JSONP without CORS. The script runs inside an opaque origin with no access to the app or its storage.
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.hidden = true;
    const finish = (error, data) => {
      clearTimeout(timeout);
      window.removeEventListener('message', receive);
      frame.remove();
      if (error) reject(error); else resolve(data);
    };
    const receive = event => {
      if (event.origin !== 'null' || event.source !== frame.contentWindow) return;
      finish(event.data?.type === view ? null : new Error('PWHL feed unavailable'), event.data?.payload);
    };
    const timeout = setTimeout(() => finish(new Error('PWHL feed timed out')), 8e3);
    window.addEventListener('message', receive);
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; script-src 'unsafe-inline' https://lscluster.hockeytech.com; base-uri 'none'; form-action 'none'">
      <script>window.angular = { callbacks:{ ${callback}:payload => parent.postMessage({ type:${JSON.stringify(view)}, payload }, ${JSON.stringify(location.origin)}) } };
      const script = document.createElement('script');
      script.onerror = () => parent.postMessage(null, ${JSON.stringify(location.origin)});
      script.src = ${JSON.stringify(url)};
      document.head.append(script);</script>`;
    document.body.append(frame);
  });
}

// The NHL box score's names, labels and order, so both leagues' pages read the same: [Game Center's key, ESPN's name, label]
const PWHL_TEAM_STATS = [
  ['blockedShots', 'blockedShots', 'Blocked Shots'], ['hits', 'hits', 'Hits'], ['shots', 'shotsTotal', 'Shots'],
  ['powerPlayGoals', 'powerPlayGoals', 'Power Play Goals'], ['powerPlayOpportunities', 'powerPlayOpportunities', 'Power Play Opportunities'],
  ['faceoffWins', 'faceoffsWon', 'Faceoffs Won'], ['faceoffWinPercentage', 'faceoffPercent', 'Faceoff Win Percent'],
  ['infractionCount', 'penalties', 'Total Penalties'], ['penaltyMinuteCount', 'penaltyMinutes', 'Penalty Minutes'],
];
const PWHL_SKATER_STATS = [
  ['goals', 'goals', 'G'], ['assists', 'assists', 'A'], ['points', 'points', 'PTS'], ['plusMinus', 'plusMinus', '+/-'], ['shots', 'shotsTotal', 'S'],
  ['hits', 'hits', 'HIT'], ['blockedShots', 'blockedShots', 'BLK'], ['penaltyMinutes', 'penaltyMinutes', 'PIM'], ['faceoffWins', 'faceoffsWon', 'FW'],
  ['faceoffLosses', 'faceoffsLost', 'FL'], ['faceoffPercent', 'faceoffPercent', 'FO%'], ['toi', 'timeOnIce', 'TOI'],
];
const PWHL_GOALIE_STATS = [['goalsAgainst', 'goalsAgainst', 'GA'], ['shotsAgainst', 'shotsAgainst', 'SA'], ['saves', 'saves', 'SV'], ['savePct', 'savePct', 'SV%'],
  ['timeOnIce', 'timeOnIce', 'TOI'], ['penaltyMinutes', 'penaltyMinutes', 'PIM']];
const pwhlName = p => [p?.firstName, p?.lastName].filter(s => typeof s === 'string' && s.trim()).join(' ').trim().slice(0, 120);
const pwhlTeamName = name => typeof name === 'string' ? name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]/g, '') : '';
const pwhlList = (value, limit) => Array.isArray(value) ? value.slice(0, limit) : [];
const pwhlValue = value => (typeof value === 'number' || typeof value === 'string') && String(value).trim() ? String(value).slice(0, 32) : '—';
const pwhlFlag = value => value === true || value === 1 || value === '1';
// HockeyTech's player ids aren't ESPN's: "ht330" ties a player's box line, plays and star together without a player page
const pwhlId = p => /^\d+$/.test(p?.id) ? 'ht' + p.id : '';
const pwhlShort = p => { const first = String(p?.firstName || '').trim(), last = String(p?.lastName || '').trim(); return first && last ? `${first[0]}. ${last}`.slice(0, 120) : pwhlName(p); };
function pwhlBoxGroup(name, roster, columns){
  const n = v => Number(v) || 0, toi = st => mins(st?.toi) || 0, goalie = name === 'goalies';
  const played = pwhlList(roster, 40).filter(p => pwhlName(p?.info) && p.stats && typeof p.stats === 'object');
  // like the NHL's: skaters by points, then ice time; a backup who didn't play isn't listed
  const list = goalie ? played.filter(p => mins(p.stats.timeOnIce) > 0 || n(p.stats.shotsAgainst) > 0)
    : [...played].sort((a, b) => n(b.stats.goals) + n(b.stats.assists) - n(a.stats.goals) - n(a.stats.assists) || toi(b.stats) - toi(a.stats));
  const athletes = list.map(({ info, stats }) => {
    const taken = n(stats.faceoffAttempts), won = n(stats.faceoffWins);
    const st = { ...stats, points:stats.points ?? n(stats.goals) + n(stats.assists), faceoffLosses:Math.max(0, taken - won),
      faceoffPercent:taken ? (won * 100 / taken).toFixed(1) : '0.0',
      savePct:n(stats.shotsAgainst) > 0 && stats.saves != null ? (n(stats.saves) / n(stats.shotsAgainst)).toFixed(3).replace(/^0/, '') : null };
    return { athlete:{ id:pwhlId(info) || undefined, displayName:pwhlName(info), shortName:pwhlShort(info), position:{ abbreviation:info.position } },
      stats:columns.map(([key]) => pwhlValue(st[key])) };
  });
  return { name, keys:columns.map(([, key]) => key), labels:columns.map(([, , label]) => label), athletes };
}
// Three stars, the goalies of record, and each team's leaders tonight, from the game summary
function pwhlStars(raw, teamIds){
  return pwhlList(raw.mostValuablePlayers, 3).flatMap((x, i) => {
    const info = x?.player?.info, id = pwhlId(info), team = teamIds.get(String(x?.team?.id));
    return id && team != null ? [{ n:i + 1, id, name:pwhlName(info), team:String(team) }] : [];
  });
}
function pwhlDecision(raw){
  const logs = [raw.homeTeam, raw.visitingTeam].flatMap(t => pwhlList(t?.goalieLog, 20));
  const of = re => { const x = logs.find(l => re.test(l?.result || '')); return x && pwhlId(x.info) ? { id:pwhlId(x.info), name:pwhlName(x.info) } : null; };
  return { win:of(/^W$/i), loss:of(/^(L|OTL|SOL)$/i) };
}
const PWHL_PHOTO = /^https:\/\/assets\.leaguestat\.com\/pwhl\/[\w/.-]+$/;
function pwhlLeaders(provider, team){
  const skaters = pwhlList(provider.skaters, 40).filter(p => pwhlName(p?.info) && p.stats);
  return { team, leaders:[['goals', 'Goals'], ['assists', 'Assists'], ['points', 'Points']].flatMap(([name, displayName]) => {
    const value = p => name === 'points' ? (Number(p.stats.goals) || 0) + (Number(p.stats.assists) || 0) : Number(p.stats[name]) || 0;
    const top = skaters.reduce((best, p) => value(p) > (best ? value(best) : 0) ? p : best, null);
    if (!top) return [];
    const photo = top.info.playerImageURL;
    return [{ name, displayName, leaders:[{ displayValue:String(value(top)), value:value(top), athlete:{ id:pwhlId(top.info) || undefined, displayName:pwhlName(top.info),
      ...(PWHL_PHOTO.test(photo) ? { headshot:{ href:photo } } : {}) } }] }];
  }) };
}
function pwhlBoxScore(raw, id, home, away){
  const pairs = [[raw?.homeTeam, home], [raw?.visitingTeam, away]];
  if (String(raw?.details?.id) !== id || pairs.some(([provider, espn]) =>
    !/^\d+$/.test(provider?.info?.id) || !pwhlTeamName(espn?.team?.displayName) ||
    pwhlTeamName(provider.info.name) !== pwhlTeamName(espn.team.displayName))) throw new Error('Wrong PWHL matchup');
  const teamIds = new Map();
  const teams = [], players = [], leaders = [];
  for (const [provider, espn] of pairs) {
    const { team, homeAway } = espn;
    teamIds.set(String(provider.info.id), team.id);
    // Game Center has no team total for blocks: the skaters' add up to it
    const blocks = pwhlList(provider.skaters, 40).map(p => p?.stats?.blockedShots).filter(v => v != null);
    const totals = { ...(blocks.length ? { blockedShots:blocks.reduce((n, v) => n + (Number(v) || 0), 0) } : {}), ...provider.stats };
    const statistics = PWHL_TEAM_STATS.flatMap(([key, name, label]) => {
      const value = pwhlValue(totals[key]);
      return value === '—' ? [] : [{ name, label, displayValue:value }];
    });
    leaders.push(pwhlLeaders(provider, team));
    teams.push({ team, homeAway, statistics });
    players.push({ team, statistics:[pwhlBoxGroup('skaters', provider.skaters, PWHL_SKATER_STATS),
      pwhlBoxGroup('goalies', provider.goalies, PWHL_GOALIE_STATS)] });
  }
  return { teamIds, teams, players, leaders, stars:pwhlStars(raw, teamIds), decision:pwhlDecision(raw), final:pwhlFlag(raw.details.final), shootout:pwhlFlag(raw.hasShootout),
    period:Math.max(0, ...pwhlList(raw.periods, 30).map(p => periodNumber(p?.info?.id) || 0)),
    goals:pairs.map(([provider]) => /^\d+$/.test(provider.stats?.goals) ? Number(provider.stats.goals) : null) };
}

const pwhlClock = value => {
  const match = String(value ?? '').match(/^(\d{1,2}):([0-5]\d)$/);
  return match ? +match[1] + ':' + match[2] : '';
};

/* HockeyTech's play feed as the hockey model's plays (js/hockey.js). Locations are on a 600×300 drawing of the rink
   (pwhlSpot). The feed lists shots on goal and blocked shots, but no misses. Players
   have HockeyTech ids (pwhlId), so they don't link to ESPN player pages. */
// A play's spot in feet from center ice: 600 across is 200 feet, 300 down is 85. Checked on 391 games: the edges of the
// feed's own "Quality" shot area land on the end-zone faceoff dots (22 feet out) and the tops of the circles.
function pwhlSpot(d){
  const at = v => v == null || v === '' ? NaN : Number(v);
  const x = (at(d?.xLocation) - 300) / 3, y = (150 - at(d?.yLocation)) * 85 / 300;
  return Math.abs(x) <= 100 && Math.abs(y) <= 42.5 ? { x, y, located:true } : { x:null, y:null, located:false };
}
/* Expected goals for a PWHL shot on goal. The NHL's formula doesn't fit: it has long shots scoring far too rarely
   (16 goals for 37 actual from beyond 40 feet this season). A logistic model on the log of the distance, the angle and
   the shot type, fitted on 19,168 shots on goal (1,572 goals) within 80 feet from the league's play-by-play, its first three seasons.
   On this season's 2,013 shots it had 170 goals for 164 actual, and told goals from saves better than the NHL's
   (AUC 0.66 against 0.64). Empty-net goals were left out. */
const PWHL_XG = { base:1.271, perLogFoot:-1.056, perDegree:-0.014, slap:0.386, backhand:-0.506 };
function pwhlXgOf(dist, angle, kind = {}){
  const z = PWHL_XG.base + PWHL_XG.perLogFoot * Math.log(Math.max(dist, 3)) + PWHL_XG.perDegree * angle
    + (kind.slap ? PWHL_XG.slap : 0) + (kind.backhand ? PWHL_XG.backhand : 0);
  return 1 / (1 + Math.exp(-z));
}
const PWHL_SHOT_TYPE = { wrist:'wrist', snap:'snap', slap:'slap', backhand:'backhand', tip:'tip' }; // "Default": not recorded
const pwhlShotType = v => PWHL_SHOT_TYPE[String(v || '').trim().toLowerCase()] || null;

function pwhlPlays(raw, teamIds, homeId, awayId, postseason){
  if (!Array.isArray(raw)) throw new Error('Invalid PWHL plays');
  const events = pwhlList(raw, 1200);
  // A goal is also logged as a shot. Keep the scoring event, with assists and strength, in the play list.
  const shotKey = (d, team, shooter) => [d.period?.id, pwhlClock(d.time), team, shooter?.id].join(':');
  const shotOf = new Map(events.filter(e => e?.event === 'shot' && e.details && pwhlFlag(e.details.isGoal))
    .map(({ details:d }) => [shotKey(d, d.shooterTeamId, d.shooter), d])); // a goal's shot has its type and goalie
  const goalShots = new Set(events.filter(e => e?.event === 'goal' && e.details)
    .map(({ details:d }) => shotKey(d, d.team?.id, d.scoredBy)));
  const hasShootout = !postseason && events.some(e => e?.event === 'shootout');
  const plays = [], scores = { [homeId]:0, [awayId]:0 }, keys = new Map(), scored = new Set();
  const home = String(homeId), away = String(awayId);
  for (const { event, details:d } of events.filter(e => e?.details)) {
    // shootout attempts have no period or time
    const attempt = event === 'shootout' && !postseason;
    const period = attempt ? 5 : periodNumber(d.period?.id), clock = attempt ? '0:00' : pwhlClock(d.time);
    if (!period || !clock) continue;
    if (hasShootout && event === 'goal' && period >= 5) continue; // its attempt has it
    const skater = pwhlName(d.player), shooter = pwhlName(d.shooter);
    let type, kind, text, team, strength = null, scoringPlay = false, blockedBy = '', penalty = null, shotType = null, net = null, result = null;
    const players = [];
    const who = (p, role) => { const name = pwhlName(p); if (name) players.push({ id:pwhlId(p), name, short:pwhlShort(p), role }); };
    switch (event) {
      case 'goal': {
        type = 'Goal'; kind = 'goal';
        team = teamIds.get(String(d.team?.id));
        if (team == null) continue;
        const goalId = d.game_goal_id ? String(d.game_goal_id) : shotKey(d, d.team?.id, d.scoredBy);
        if (scored.has(goalId)) continue;
        scored.add(goalId);
        scoringPlay = postseason || period < 5;
        const assists = pwhlList(d.assists, 2).map(pwhlName).filter(Boolean);
        text = [pwhlName(d.scoredBy), scoringPlay ? 'scores' : 'scores in the shootout'].filter(Boolean).join(' ');
        if (assists.length && scoringPlay) text += ' · Assists: ' + assists.join(', ');
        who(d.scoredBy, 'scorer');
        if (scoringPlay) pwhlList(d.assists, 2).forEach(a => who(a, 'assist'));
        const shot = shotOf.get(shotKey(d, d.team?.id, d.scoredBy));
        shotType = pwhlShotType(shot?.shotType);
        who(shot?.goalie, 'goalie');
        if (pwhlFlag(d.properties?.isEmptyNet)) strength = 'en';
        else if (pwhlFlag(d.properties?.isPowerPlay)) strength = 'pp';
        else if (pwhlFlag(d.properties?.isShortHanded)) strength = 'sh';
        break;
      }
      case 'shot':
      case 'blocked_shot': {
        if (event === 'shot' && pwhlFlag(d.isGoal) && goalShots.has(shotKey(d, d.shooterTeamId, d.shooter))) continue;
        const blocked = event === 'blocked_shot', blocker = pwhlName(d.blocker);
        type = blocked ? 'Blocked Shot' : 'Shot On Goal'; kind = blocked ? 'block' : 'shot';
        team = teamIds.get(String(d.shooterTeamId));
        // HockeyTech credits a block to the shooter's team; ESPN, and so the model's blockedBy, to the other one
        if (blocked && team != null) blockedBy = String(team) === home ? away : home;
        text = [shooter, blocked ? 'shot blocked' + (blocker ? ' by ' + blocker : '') : 'shot on goal'].filter(Boolean).join(' ');
        who(d.shooter, 'shooter');
        if (blocked) who(d.blocker, 'blocker'); else who(d.goalie, 'goalie');
        shotType = pwhlShotType(d.shotType);
        break;
      }
      case 'faceoff': {
        type = 'Faceoff'; kind = 'faceoff';
        if (![true, false, 0, 1, '0', '1'].includes(d.homeWin)) continue;
        const won = pwhlFlag(d.homeWin);
        team = won ? home : away;
        const winner = pwhlName(won ? d.homePlayer : d.visitingPlayer), opponent = pwhlName(won ? d.visitingPlayer : d.homePlayer);
        text = [winner, 'wins the faceoff' + (opponent ? ' against ' + opponent : '')].filter(Boolean).join(' ');
        who(won ? d.homePlayer : d.visitingPlayer, 'winner'); who(won ? d.visitingPlayer : d.homePlayer, 'loser');
        break;
      }
      case 'penalty': {
        type = 'Penalty'; kind = 'penalty';
        team = teamIds.get(String(d.againstTeam?.id));
        const reason = typeof d.description === 'string' ? d.description.slice(0, 100) : '';
        const minutes = Number(d.minutes);
        const bench = pwhlFlag(d.isBench) || !pwhlName(d.takenBy);
        text = [bench ? 'Bench' : pwhlName(d.takenBy), reason || 'Penalty'].join(' · '); // the length is in the penalty's tag
        const min = minutes > 0 && minutes <= 60 ? minutes : 0;
        penalty = { min, kind:/misconduct/i.test(reason) || min >= 10 ? 'Misconduct' : min === 5 ? 'Major' : min ? 'Minor' : '', name:reason || 'Penalty' };
        who(d.takenBy, 'penalized');
        break;
      }
      case 'hit':
        type = 'Hit'; kind = 'hit';
        team = teamIds.get(String(d.teamId));
        text = [skater, 'hits', pwhlName(d.onPlayer)].filter(Boolean).join(' ');
        who(d.player, 'hitter'); who(d.onPlayer, 'hit');
        break;
      case 'goalie_change': {
        type = 'Goalie Change'; kind = 'other';
        team = teamIds.get(String(d.team_id));
        const incoming = pwhlName(d.goalieComingIn), outgoing = pwhlName(d.goalieGoingOut);
        if (!incoming && !outgoing) continue;
        text = incoming ? incoming + ' enters the net' : outgoing + ' leaves the net';
        net = incoming ? 'in' : 'empty';
        break;
      }
      case 'shootout': {
        if (!attempt) continue;
        const scored = pwhlFlag(d.isGoal);
        type = scored ? 'Goal' : 'Shootout attempt'; kind = scored ? 'goal' : 'shot';
        team = teamIds.get(String(d.shooterTeam?.id));
        if (team == null) continue;
        text = [shooter, scored ? 'scores in the shootout' : `doesn't score in the shootout`].filter(Boolean).join(' ');
        if (!scored) result = 'No goal'; // the feed doesn't say whether it was saved or missed
        who(d.shooter, scored ? 'scorer' : 'shooter'); who(d.goalie, 'goalie');
        break;
      }
      default: continue;
    }
    if (scoringPlay) scores[team]++;
    const key = [event, period, clock, team, text].join(':');
    const count = (keys.get(key) || 0) + 1;
    keys.set(key, count);
    const shootout = !postseason && period >= 5;
    plays.push({ id:`pwhl:${key}:${count}`, seq:plays.length, kind, period, periodType:shootout ? 'so' : period >= 4 ? 'ot' : 'reg', clock,
      t:hockeyElapsed(period, clock, shootout), team:team == null ? '' : String(team), blockedBy, players, ...pwhlSpot(d),
      strength, emptyNet:strength === 'en', shotType, penalty, scoring:scoringPlay, score:{ away:scores[away], home:scores[home] },
      shootout, text, label:type, ...(net && { net }), ...(result && { result }) });
  }
  return plays;
}

const pwhlTeamStatsAvailable = teams => Array.isArray(teams) && teams.some(t => t?.statistics?.length);
const pwhlPlayerStatsAvailable = players => Array.isArray(players) && players.some(t => t?.statistics?.some(group => group?.athletes?.length));
const pwhlEspnPlaysAvailable = plays => Array.isArray(plays) && plays.some(play => play?.text);
function pwhlFinalPlays(plays, box){
  const last = plays.at(-1);
  return !!(box?.final && last && last.period >= box.period && (box.shootout ? plays.some(p => p.shootout) :
    [last.score.home, last.score.away].every((score, i) => box.goals[i] == null || score === box.goals[i])));
}

function pwhlGameData(s, p){
  if (p?.series && !s.seasonseries?.length) s = { ...s, seasonseries:[p.series] };
  if (!p?.box) return s;
  const boxscore = { ...s.boxscore };
  if (!pwhlTeamStatsAvailable(boxscore.teams)) boxscore.teams = p.box.teams;
  if (!pwhlPlayerStatsAvailable(boxscore.players)) boxscore.players = p.box.players;
  const leaders = s.leaders?.some(t => t.leaders?.length) ? s.leaders : p.box.leaders;
  return { ...s, boxscore, leaders };
}
// Its three stars and goalies of record, when the box score they name players from is Game Center's too
const pwhlModelNames = (s, p) => p?.box && s?.boxscore?.players === p.box.players && (p.box.stars.length || p.box.decision.win) ? p.box : null;
/* The season series: ESPN's summary leaves it out for the PWHL, so it comes from the home team's schedule, once a page */
function pwhlSeries(events, awayId, homeId, abbr){
  const ids = [String(awayId), String(homeId)], wins = { [ids[0]]:0, [ids[1]]:0 };
  const list = (events || []).filter(e => { const cs = e.competitions?.[0]?.competitors || []; return cs.length === 2 && cs.every(c => ids.includes(String(c.team?.id))); })
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).map(e => {
      const c = e.competitions[0], st = (c.status || e.status)?.type, competitors = c.competitors.map(x => ({ homeAway:x.homeAway, team:x.team, score:scoreOf(x.score), winner:x.winner }));
      const won = st?.completed && competitors.find(x => x.winner);
      if (won) wins[String(won.team.id)]++;
      return { id:String(e.id), date:e.date, statusType:st, competitors };
    });
  if (!list.length) return null;
  const [a, h] = ids.map(id => wins[id]), lead = Math.max(a, h), trail = Math.min(a, h);
  const summary = !lead ? '' : a === h ? `Series tied ${a}-${h}` : `${abbr(a > h ? ids[0] : ids[1])} leads series ${lead}-${trail}`;
  return { type:'season', summary, totalCompetitions:list.length, events:list };
}
async function loadPwhlSeries(game, g){
  const p = game.pwhl ||= {}, away = g.away?.team?.id, home = g.home?.team?.id;
  if (game.tab !== 'preview' || p.seriesStarted || p.series || away == null || home == null || g.s.seasonseries?.length) return;
  p.seriesStarted = true;
  const season = g.s.header?.season?.year, base = `${API}/${SPORT[g.league]}/${g.league}/teams/${encodeURIComponent(home)}`;
  try {
    const { value } = await teamSchedule(scheduleUrls(g.league, base, season ? `season=${encodeURIComponent(season)}` : '')[0], home);
    p.series = pwhlSeries(value?.events, away, home, id => g.byId(id)?.team?.abbreviation || '');
  } catch (e) { console.warn(e.message); p.seriesStarted = false; }
  if (p.series && isCurrentGame(game) && game.tab === 'preview') renderGame(game);
}
// Game Center's plays for the hockey model, when ESPN has none with text
const pwhlModelPlays = (s, p) => !pwhlEspnPlaysAvailable(s?.plays) && p?.plays?.length ? p.plays : null;

function pwhlSource(g){
  const p = g.pwhl, { tab } = gameUi(g);
  if (g.league !== 'pwhl' || !p?.id || tab === 'preview') return '';
  const box = g.s.boxscore || {};
  const plays = ['gamecast', 'plays', 'summary'].includes(tab) && !!g.hockeyPlays?.length;
  const supplied = plays || (tab === 'box' && box.players === p.box?.players && pwhlPlayerStatsAvailable(box.players)) ||
    (['gamecast', 'team'].includes(tab) && box.teams === p.box?.teams && pwhlTeamStatsAvailable(box.teams));
  return `<div class="note">${supplied ? 'Game details from ' : ''}<a class="plink" href="https://www.thepwhl.com/en/stats/game-center/${esc(p.id)}">PWHL Game Center</a>${supplied && p.delayed ? ' · Updates delayed' : ''}${plays ? ' · Play times are elapsed in each period' : ''}</div>`;
}

async function loadPwhlDetails(game, g){
  if (document.hidden || (g.state !== 'in' && !g.officialFinal)) return;
  const p = game.pwhl ||= {};
  const final = g.officialFinal, justEnded = final && !p.finalUntil, now = Date.now();
  if (p.pending || p.missing || (!justEnded && (now - (p.at ?? -Infinity) < PWHL_DETAILS_MS ||
    (final && (p.complete || now >= p.finalUntil))))) return;
  if (justEnded) p.finalUntil = now + PWHL_FINAL_WAIT_MS;
  p.pending = true;
  p.at = now;
  try {
    const ids = await cachedResponse(pwhlGameIds, 'ids', Infinity, () => getJSON('data/pwhl-games.json'));
    if (!isCurrentGame(game) || document.hidden) return;
    const id = ids?.[game.id];
    if (typeof id !== 'string' || !/^\d+$/.test(id)) { p.missing = true; return; }
    p.id = id;
    const needBox = !final || !p.box?.final;
    const needPlays = !pwhlEspnPlaysAvailable(game.s.plays) && (!final || !p.finalPlays);
    if (!needPlays && pwhlTeamStatsAvailable(game.s.boxscore?.teams) && pwhlPlayerStatsAvailable(game.s.boxscore?.players)) {
      p.complete = true;
      return;
    }
    const [summary, events] = await Promise.allSettled([
      needBox ? pwhlFeed(id, 'gameSummary').then(raw => pwhlBoxScore(raw, id, g.home, g.away)) : p.box,
      needPlays ? pwhlFeed(id, 'gameCenterPlayByPlay') : null,
    ]);
    const box = summary.status === 'fulfilled' ? summary.value : null;
    if (box) p.box = box;
    let playsDelayed = events.status === 'rejected';
    if (needPlays && events.status === 'fulfilled' && p.box) {
      const plays = pwhlPlays(events.value, p.box.teamIds, g.home.team.id, g.away.team.id, Number(g.s.header?.season?.type) === 3);
      if (plays.length) p.plays = plays;
      else playsDelayed = !!p.plays?.length;
      // The play feed can trail the final box score. Wait for the reported goals and last period.
      p.finalPlays = final && pwhlFinalPlays(plays, p.box);
      if (final && !p.finalPlays) playsDelayed = true;
    }
    p.delayed = summary.status === 'rejected' || playsDelayed || (final && !p.box?.final);
    p.complete = !!(p.box?.final && (!needPlays || p.finalPlays));
  } catch {
    p.delayed = true;
  } finally {
    p.pending = false;
    if (isCurrentGame(game) && !document.hidden) {
      renderGame(game);
      const current = gameCtx(game);
      if (current.officialFinal && !p.missing && !p.complete) {
        if (!p.finalUntil) loadPwhlDetails(game, current);
        else if (Date.now() < p.finalUntil) {
          clearTimeout(p.retry);
          p.retry = setTimeout(() => { if (isCurrentGame(game)) loadPwhlDetails(game, gameCtx(game)); }, PWHL_DETAILS_MS);
        }
      }
    }
  }
}
