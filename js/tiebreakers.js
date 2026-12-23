/* ---------- NFL tiebreakers: which rival's win hurts the local team more ----------
   When both teams in a game are rivals, play out each result and see where the local team would be seeded.
   Rules: https://operations.nfl.com/the-rules/nfl-tiebreaking-procedures (head-to-head, conference and common games, strength
   of victory and schedule). The steps after those need points rankings: a tie that gets that far is left undecided.
   Records come from the standings. Head-to-head and common games come from the tied teams' schedules, loaded only for
   a tie that involves the local team. */
const winRate = ([w, l, t = 0]) => w + l + t ? (w + t / 2) / (w + l + t) : 0;
const recordText = ([w, l, t = 0]) => `${w}-${l}${t ? '-' + t : ''}`;
const splitRecord = stat => {
  const m = String(stat?.summary || stat?.displayValue || '').match(/^(\d+)-(\d+)(?:-(\d+))?$/);
  return m ? [+m[1], +m[2], +(m[3] || 0)] : null;
};
const scheduleUrl = (league, id) => scheduleUrls(league, `${API}/${SPORT[league]}/${league}/teams/${id}`)[0];

// A team's finished regular-season games as { opp, points } (1 win, 0.5 tie, 0 loss), or null if its schedule isn't loaded
function tiebreakResults(league, season, id, skipGame){
  const entry = teamSchedules.get(scheduleUrl(league, id)), value = entry?.value;
  if (!value || Date.now() - entry.at >= STALE_SCORES_MS) return null;
  if (season && value.season?.year && Number(value.season.year) !== Number(season)) return null;
  return value.events.flatMap(e => {
    const c = e.competitions?.[0], status = (c?.status || e.status)?.type;
    if (String(e.id) === String(skipGame) || !regularRaceGame(league, e) || !isConfirmedFinal(status, ...(c?.competitors || []))) return [];
    const mine = c.competitors.find(x => String(x.team?.id) === id), other = c.competitors.find(x => x !== mine);
    if (!mine || !other?.team?.id) return [];
    return [{ opp:String(other.team.id), points:mine.winner ? 1 : other.winner ? 0 : 0.5 }];
  });
}

/* The local team's conference seed if winnerId beats loserId, and what decided its tie with the winner.
   needed collects the teams whose schedules matter. seed is null when a tie with the local team can't be settled. */
function tiebreakSeed(league, season, data, localId, gameId, winnerId, loserId, needed){
  const teams = new Map();
  for (const conference of data?.children || []) for (const division of conference.children || []) {
    for (const r of standRows(division.standings?.entries || [])) teams.set(r.id, { id:r.id, conference, division, seed:r.seed ?? 99,
      all:[r.w, r.l, r.t], conf:splitRecord(r.st['vs. Conf.']), div:splitRecord(r.st['vs. Div.'] || r.st.divisionRecord) });
  }
  const local = teams.get(localId), winner = teams.get(winnerId), loser = teams.get(loserId);
  if (!local || !winner || !loser) return { seed:null };
  for (const [team, i] of [[winner, 0], [loser, 1]]) {
    team.all[i]++;
    if (winner.conference === loser.conference && team.conf) team.conf[i]++;
    if (winner.division === loser.division && team.div) team.div[i]++;
  }
  const results = new Map();
  const resultsOf = id => {
    if (!results.has(id)) {
      const list = tiebreakResults(league, season, id, gameId);
      if (list && id === winnerId) list.push({ opp:loserId, points:1 });
      if (list && id === loserId) list.push({ opp:winnerId, points:0 });
      results.set(id, list);
    }
    return results.get(id);
  };
  const rate = games => games.reduce((sum, x) => sum + x.points, 0) / games.length;
  const add = (a, b) => a.map((n, i) => n + b[i]);

  // Each step returns a value per team (highest wins), null when the step doesn't apply, or undefined when data is missing
  const split = key => group => group.every(t => t[key]) ? group.map(t => winRate(t[key])) : undefined;
  const withResults = step => group => {
    const lists = group.map(t => resultsOf(t.id));
    return lists.every(Boolean) ? step(group, lists) : undefined;
  };
  const headToHead = withResults((group, lists) => {
    const games = lists.map((list, i) => list.filter(x => group.some((t, j) => j !== i && t.id === x.opp)));
    return games.every(x => x.length) ? games.map(rate) : null;
  });
  // Three or more wild-card teams: only a team that beat, or lost to, every other one is separated
  const sweep = withResults((group, lists) => {
    const marks = lists.map((list, i) => {
      const against = group.filter((t, j) => j !== i).map(t => list.filter(x => x.opp === t.id));
      if (!against.every(x => x.length)) return 0;
      const rates = against.map(rate);
      return rates.every(x => x > 0.5) ? 1 : rates.every(x => x < 0.5) ? -1 : 0;
    });
    return marks.some(Boolean) ? marks : null;
  });
  const common = min => withResults((group, lists) => {
    const shared = lists.map(list => list.filter(x => lists.every(other => other.some(y => y.opp === x.opp))));
    return shared.every(x => x.length >= min) ? shared.map(rate) : null;
  });
  const strength = beaten => withResults((group, lists) => lists.map(list => winRate(list.filter(x => !beaten || x.points === 1)
    .reduce((sum, x) => add(sum, teams.get(x.opp)?.all || [0, 0, 0]), [0, 0, 0]))));
  const last = [['strength of victory', strength(true)], ['strength of schedule', strength(false)]];
  const divisionSteps = () => [['head-to-head', headToHead], ['division record', split('div')], ['record in common games', common(1)],
    ['conference record', split('conf')], ...last];
  const wildCardSteps = group => [['head-to-head', group.length > 2 ? sweep : headToHead], ['conference record', split('conf')],
    ['record in common games', common(4)], ...last];

  let unsettled = false;
  function best(group, steps){
    const mine = group.includes(local);
    if (mine && group.length > 1) group.forEach(t => needed.add(t.id));
    let by = '';
    while (group.length > 1) {
      let kept = null;
      for (const [name, step] of steps(group)) {
        const values = step(group);
        if (values === undefined) break;
        if (!values) continue;
        const top = Math.max(...values), left = group.filter((t, i) => top - values[i] < 1e-9);
        if (left.length < group.length) { kept = left; by = name; break; }
      }
      if (!kept) {
        // Between other teams the order hardly matters here, so ESPN's stands
        if (mine) unsettled = true;
        return { team:[...group].sort((a, b) => a.seed - b.seed)[0], by:'' };
      }
      group = kept; // a team dropped out: whoever is left starts again from the first step
    }
    return { team:group[0], by };
  }
  const leaders = list => {
    const top = Math.max(...list.map(t => winRate(t.all)));
    return list.filter(t => top - winRate(t.all) < 1e-9);
  };
  const ranked = (list, steps) => {
    const left = [...list], order = [];
    while (left.length) {
      const { team } = best(leaders(left), steps);
      order.push(...left.splice(left.indexOf(team), 1));
    }
    return order;
  };
  const divisions = (local.conference.children || []).map(d => ranked([...teams.values()].filter(t => t.division === d), divisionSteps))
    .filter(d => d.length);
  const order = ranked(divisions.map(d => d.shift()), wildCardSteps);
  while (divisions.some(d => d.length)) {
    // Only the top team left in each division is compared for a wild card
    const { team } = best(leaders(divisions.filter(d => d.length).map(d => d[0])), wildCardSteps);
    order.push(divisions.find(d => d[0] === team).shift());
  }
  const seed = unsettled ? null : order.indexOf(local) + 1;
  let tie = null;
  if (seed && Math.abs(winRate(winner.all) - winRate(local.all)) < 1e-9 && order.indexOf(winner) < order.indexOf(local)) {
    const { team, by } = best([winner, local], winner.division === local.division ? divisionSteps : wildCardSteps);
    const key = { 'conference record':'conf', 'division record':'div' }[by];
    tie = { record:recordText(winner.all), by:team === winner ? by : '',
      detail:key && team === winner ? `${recordText(winner[key])} to ${recordText(local[key])}` : '' };
  }
  return { seed, tie };
}

/* For a game between two rivals: { target, why } where target is the team to root against, or null when neither result is
   worse or a tie can't be settled. needed: team ids whose schedules the answer depends on. */
function tiebreakPick(race, g, data, needed = new Set()){
  if (!data || !race.teamId || !leagueOf(g.league).tiebreakers) return null;
  const sides = [g.home, g.away], ids = sides.map(s => String(s.id));
  const [home, away] = ids.map((id, i) => tiebreakSeed(g.league, g.season, data, race.teamId, g.id, id, ids[1 - i], needed));
  if (!home.seed || !away.seed || home.seed === away.seed) return null;
  const homeHurts = home.seed > away.seed, bad = homeHurts ? home : away, good = homeHurts ? away : home;
  const rival = homeHurts ? g.home : g.away, cheer = homeHurts ? g.away : g.home;
  const row = watchRaceRows({ value:data }).get(race.teamId), local = watchTeamPhrase(g.league, row), Local = local[0].toUpperCase() + local.slice(1);
  const { tie } = bad;
  const tied = tie ? `A win by ${watchTeamPhrase(g.league, rival)} would tie them with ${local} at ${tie.record}, and they'd hold the tiebreaker${
    tie.by ? ` on ${tie.by}${tie.detail ? ` (${tie.detail})` : ''}` : ''}. ` : '';
  return { target:String(rival.id), why:`${tied}${Local} would be ${ordinal(good.seed)} in the conference if ${
    watchTeamPhrase(g.league, cheer)} win, ${ordinal(bad.seed)} if ${watchTeamPhrase(g.league, rival)} win.` };
}

// Whether a game is between two of the team's rivals and still undecided, so tiebreakers can settle the pick
const needsTiebreak = (race, g) => g.state !== 'post' && !!leagueOf(g.league).tiebreakers
  && race.rivals.has(String(g.home?.id)) && race.rivals.has(String(g.away?.id));
/* Load the schedules those picks depend on. Resolves to true when any of them changed. One result can bring in another
   team (a three-way tie), so look again after each round. */
async function loadTiebreaks(race, games, data){
  let changed = false;
  for (const g of games.filter(g => needsTiebreak(race, g))) {
    const asked = new Set();
    for (;;) {
      const needed = new Set();
      tiebreakPick(race, g, data, needed);
      const ids = [...needed].filter(id => !asked.has(id));
      if (!ids.length) break;
      await Promise.all(ids.map(async id => {
        asked.add(id);
        const url = scheduleUrl(g.league, id), before = teamSchedules.get(url)?.value;
        await teamSchedule(url, id, STANDINGS_MS).catch(() => null); // without it the pick stays undecided
        if (teamSchedules.get(url)?.value !== before) changed = true;
      }));
    }
  }
  return changed;
}
