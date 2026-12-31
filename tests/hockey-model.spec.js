// The hockey game model, built from recorded ESPN games (tests/fixtures/nhl-*.json, from scripts/record-fixture.mjs).
// The parity checks hold the model to what hockey features show (shots by period, penalties, shot attempts).
const { test, expect } = require('./helpers');
const final = require('./fixtures/nhl-final.json');       // SJ at PIT, decided in overtime
const shootout = require('./fixtures/nhl-shootout.json'); // SJ at Utah, decided in a shootout

test.beforeEach(async ({ page }) => {
  await page.route(/site\.api\.espn\.com/, r => r.fulfill({ status:200, contentType:'application/json', headers:{ 'access-control-allow-origin':'*' }, body:'{"events":[]}' }));
  await page.goto('/#/');
  await page.waitForFunction(() => typeof hockeyFromEspn === 'function');
});

// A game page's game object around a recorded summary, as the app builds it
const asGame = () => `s => {
  const comp = s.header.competitions[0], side = h => comp.competitors.find(c => c.homeAway === h);
  return { league:'nhl', state:comp.status.type.state, s, comp, away:side('away'), home:side('home') };
}`;

test('ESPN adapter: teams, plays and their kinds, from a recorded overtime final', async ({ page }) => {
  const r = await page.evaluate(s => {
    const m = hockeyFromEspn(s);
    const kinds = {};
    for (const p of m.plays) kinds[p.kind] = (kinds[p.kind] || 0) + 1;
    const sog = Object.fromEntries(m.teams.map(t => [t.abbr, m.plays.filter(p => p.team === t.id && (p.kind === 'shot' || p.kind === 'goal')).length]));
    const goals = Object.fromEntries(m.teams.map(t => [t.abbr, m.plays.filter(p => p.team === t.id && p.scoring).length]));
    const block = m.plays.find(p => p.kind === 'block'), miss = m.plays.find(p => p.kind === 'miss'), face = m.plays.find(p => p.kind === 'faceoff' && p.players.length === 2);
    const goal = m.plays.find(p => p.kind === 'goal'), pen = m.plays.find(p => p.kind === 'penalty' && p.players.length);
    const teamOf = id => m.teams.find(t => [...(m.skaters[t.id] || []), ...(m.goalies[t.id] || [])].some(x => x.id === id))?.id;
    const own = m.plays.filter(p => p.kind === 'block' && p.team === p.blockedBy);
    return {
      own:own.map(p => p.text), ownOk:own.every(p => teamOf(p.players.find(x => x.role === 'shooter').id) === p.team),
      teams:m.teams.map(t => [t.abbr, t.side, t.score, t.stats.shotsTotal]), postseason:m.postseason, n:m.plays.length, kinds, sog, goals,
      block:{ shooterTeam:teamOf(block.players.find(x => x.role === 'shooter').id) === block.team, blockerTeam:teamOf(block.players.find(x => x.role === 'blocker').id) === block.blockedBy },
      missGoalie:teamOf(miss.players.find(x => x.role === 'goalie')?.id) !== miss.team,
      face:face.players.map(x => x.role), faceTeam:teamOf(face.players[0].id) === face.team,
      goal:{ roles:goal.players.map(x => x.role), scoring:goal.scoring, shotType:goal.shotType, strength:goal.strength, located:goal.located },
      pen:{ roles:pen.players.map(x => x.role), min:pen.penalty.min, kind:pen.penalty.kind, team:teamOf(pen.players[0].id) === pen.team },
      periods:[...new Set(m.plays.map(p => `${p.period}${p.periodType}`))], lastScore:m.plays.at(-1).score,
      elapsedOk:m.plays.every((p, i) => !i || p.t >= m.plays[i - 1].t - 1e-9),
      noRaw:m.plays.every(p => !('participants' in p) && !('type' in p)),
    };
  }, final);
  expect(r.teams).toEqual([['SJ', 'away', 2, 31], ['PIT', 'home', 3, 33]]);
  expect(r.postseason).toBe(false);
  expect(r.n).toBe(289);
  expect(r.kinds).toEqual({ 'period-start':4, faceoff:45, stoppage:37, shot:59, hit:30, giveaway:33, miss:24, block:36, takeaway:8, goal:5,
    'period-end':4, penalty:3, 'game-end':1 });
  expect(r.sog).toEqual({ SJ:31, PIT:33 }); // shots and goals in the plays add up to the box score's shots on goal
  expect(r.goals).toEqual({ SJ:2, PIT:3 });
  expect(r.block).toEqual({ shooterTeam:true, blockerTeam:true });
  // a teammate's block stays with the shooter's team
  expect(r.own).toContain('Darnell Nurse shot blocked by Cam Lund');
  expect(r.ownOk).toBe(true);
  expect(r.missGoalie).toBe(true);
  expect(r.face).toEqual(['winner', 'loser']);
  expect(r.faceTeam).toBe(true);
  expect(r.goal).toEqual({ roles:['scorer', 'assist', 'assist'], scoring:true, shotType:'wrist', strength:'ev', located:true });
  expect(r.pen).toMatchObject({ min:2, kind:'Minor', team:true });
  expect(r.pen.roles[0]).toBe('penalized');
  expect(r.periods).toEqual(['1reg', '2reg', '3reg', '4ot']);
  expect(r.lastScore).toEqual({ away:2, home:3 });
  expect(r.elapsedOk).toBe(true);
  expect(r.noRaw).toBe(true);
});

test('ESPN adapter preserves unknown period, clock, and score fields', async ({ page }) => {
  const plays = await page.evaluate(() => hockeyFromEspn({ plays:[
    { id:'1', period:{ number:'2' }, clock:{ displayValue:'0:00' }, awayScore:0, homeScore:'2' },
    { id:'2', period:{ number:'unknown' }, homeScore:2 },
    { id:'3', period:{ number:-1 }, clock:{ displayValue:'5:37' } },
    { id:'4', period:{ number:2 }, clock:{ displayValue:'--' } },
  ] }).plays);
  expect(plays[0]).toMatchObject({ period:2, periodType:'reg', clock:'0:00', t:20, score:{ away:0, home:2 } });
  expect(plays[1]).toMatchObject({ period:null, periodType:null, clock:null, score:{ away:null, home:2 } });
  expect(plays[2]).toMatchObject({ period:null, clock:'5:37', score:{ away:null, home:null } });
  expect(plays[3]).toMatchObject({ period:2, clock:null, score:{ away:null, home:null } });
});

test('ESPN adapter: box score lines, three stars and the decision', async ({ page }) => {
  const r = await page.evaluate(s => {
    const m = hockeyFromEspn(s), [A, H] = m.teams;
    const celebrini = m.skaters[A.id].find(x => x.name === 'Macklin Celebrini');
    const sum = (list, k) => list.reduce((n, x) => n + (x[k] || 0), 0);
    return {
      counts:m.teams.map(t => [m.skaters[t.id].length, m.goalies[t.id].length]), celebrini,
      // each team's skater shots add up to its shots on goal, and its goalie saves to the other team's shots less goals
      sog:m.teams.map(t => sum(m.skaters[t.id], 'sog') === t.stats.shotsTotal),
      saves:[[A, H], [H, A]].map(([t, o]) => sum(m.goalies[t.id], 'sv') === o.stats.shotsTotal - o.score),
      goalsFromLines:m.teams.map(t => sum(m.skaters[t.id], 'g')),
      stars:m.stars.map(x => [x.n, x.name, x.team]), decision:[m.decision.win?.name, m.decision.loss?.name],
      onIce:Object.keys(m.onIce).sort().join() === m.teams.map(t => t.id).sort().join() && Object.values(m.onIce).every(x => x.every(id => typeof id === 'string')),
    };
  }, final);
  expect(r.counts).toEqual([[18, 1], [18, 1]]);
  expect(r.celebrini).toMatchObject({ pos:'C', jersey:'71', g:0, a:2, pts:2, sog:0, pm:1, toi:'20:16', ppToi:'0:43', evToi:'19:33', shifts:24, hits:1, blocks:1, fow:8, fol:8 });
  expect(r.sog).toEqual([true, true]);
  expect(r.saves).toEqual([true, true]);
  expect(r.goalsFromLines).toEqual([2, 3]);
  expect(r.stars.map(x => x[0])).toEqual([1, 2, 3]);
  expect(r.stars[0][1]).toBe('Sidney Crosby');
  expect(r.decision).toEqual(['Sergei Murashov', 'Yaroslav Askarov']);
  expect(r.onIce).toBe(true);
});

test('ESPN adapter: a shootout is marked, scores nothing and keeps the game score', async ({ page }) => {
  const r = await page.evaluate(s => {
    const m = hockeyFromEspn(s), so = m.plays.filter(p => p.shootout);
    const goals = Object.fromEntries(m.teams.map(t => [t.abbr, m.plays.filter(p => p.team === t.id && p.scoring).length]));
    return { teams:m.teams.map(t => [t.abbr, t.score]), goals, so:so.length, soGoals:so.filter(p => p.kind === 'goal').length,
      soTypes:[...new Set(so.map(p => p.periodType))], soScore:[...new Set(so.map(p => `${p.score.away}-${p.score.home}`))],
      soScoring:so.some(p => p.scoring), shotTypes:so.filter(p => p.kind === 'goal').map(p => p.shotType),
      ppGoals:m.plays.filter(p => p.scoring && p.strength === 'pp').length, majors:m.plays.filter(p => p.penalty?.kind === 'Major').length,
      // overtime runs 60–65 in the regular season, and the shootout takes no game time
      otMax:Math.max(...m.plays.filter(p => p.periodType === 'ot').map(p => p.t)), soT:[...new Set(so.map(p => p.t))], lastT:m.plays.at(-1).t };
  }, shootout);
  expect(r.teams).toEqual([['SJ', 6], ['UTA', 5]]); // 5–5 after overtime, the shootout winner gets the extra goal
  expect(r.goals).toEqual({ SJ:5, UTA:5 });
  expect(r.so).toBeGreaterThan(0);
  expect(r.soGoals).toBe(3);
  expect(r.soTypes).toEqual(['so']);
  expect(r.soScore).toEqual(['5-5']);
  expect(r.soScoring).toBe(false);
  expect(r.shotTypes).toEqual(['wrist', 'backhand', 'wrist']);
  expect(r.ppGoals).toBe(4);
  expect(r.majors).toBe(4);
  expect(r.otMax).toBeLessThanOrEqual(65);
  expect(r.soT).toEqual([65]);
  expect(r.lastT).toBe(65);
});

test('the model agrees with what hockey features show', async ({ page }) => {
  for (const fx of [final, shootout]) {
    const r = await page.evaluate(([s, mk]) => {
      const g = eval(mk)(s), m = hockeyGame(g);
      // shots on goal by period (Team Stats rows)
      const sp = nhlShotsByPeriod(g);
      // (which periods count as played is the table's call, from the line score: compare the counts it shows)
      const bySide = side => { const t = m.teams.find(x => x.side === side);
        return sp.periods.map((n, i) => sp[side].by[i] == null ? null : m.plays.filter(p => !p.shootout && p.team === t.id && p.period === n && (p.kind === 'shot' || p.kind === 'goal')).length); };
      // penalties (penalty summary, power play, penalty box)
      const pens = nhlPenaltyState(g).pens.map(x => [x.id, x.team, x.m, x.kind, +x.t.toFixed(3)]);
      const mpens = m.plays.filter(p => p.kind === 'penalty' && !p.shootout).map(p => [p.id, p.team, p.penalty.min, p.penalty.kind, +p.t.toFixed(3)]);
      // shot attempts (chances, insights), a teammate's block counted for the shooter's team
      const ch = nhlChances(g);
      const att = Object.fromEntries(m.teams.map(t => [t.id, m.plays.filter(p => hockeyAttempt(p) && p.team === t.id).length]));
      const same = m.teams.every(t => ch.by[t.id].att === att[t.id]);
      // the same model object for the same summary
      const once = hockeyGame(g) === m;
      return { shots:[sp.away.by, sp.home.by], model:[bySide('away'), bySide('home')], pens, mpens, same, once };
    }, [fx, asGame()]);
    expect(r.model).toEqual(r.shots);
    expect(r.mpens).toEqual(r.pens);
    expect(r.same).toBe(true);
    expect(r.once).toBe(true);
  }
});

test('hockeyGame is only for hockey, and an empty summary gives an empty model', async ({ page }) => {
  const r = await page.evaluate(() => {
    const empty = hockeyFromEspn({});
    return { nfl:hockeyGame({ league:'nfl', s:{} }), none:hockeyGame({ league:'nhl' }), empty:[empty.teams.length, empty.plays.length, empty.stars.length, empty.decision] };
  });
  expect(r.nfl).toBeNull();
  expect(r.none).toBeNull();
  expect(r.empty).toEqual([0, 0, 0, { win:null, loss:null }]);
});

test('NHL features on the model: a recorded final, as the game page draws it', async ({ page }) => {
  const r = await page.evaluate(([s, mk]) => {
    const g = { ...eval(mk)(s), ac:'#111', hc:'#222' };
    g.byId = id => [g.away, g.home].find(c => String(c.team.id) === String(id));
    const text = h => { const el = document.createElement('div'); el.innerHTML = h; return el; };
    const chances = text(nhlChancesBox(g)), stars = text(nhlThreeStars(g)), pens = text(nhlPenaltySummary(g)), chart = text(nhlShots(g));
    const out = {
      chances:[...chances.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent).join(' ')),
      gsax:chances.querySelector('.gsax').textContent,
      stars:[...stars.querySelectorAll('li')].map(li => `${li.querySelector('.nm').textContent}: ${li.querySelector('.meta').textContent}`),
      decision:stars.querySelector('.note').textContent,
      pens:[pens.querySelector('h3 .sub').textContent, ...[...pens.querySelectorAll('li')].map(li => `${li.querySelector('.clk').textContent} ${li.querySelector('.penl').textContent}`)],
      chart:chart.querySelector('h3 .sub').textContent, dots:chart.querySelectorAll('svg g').length,
      byPeriod:nhlShotsByPeriod(g),
    };
    return out;
  }, [final, asGame()]);
  expect(r.chances).toEqual(['SJ 2 2.9 10 60', 'PIT 3 3.2 10 64']);
  expect(r.gsax).toBe('Goaltending: Yaroslav Askarov +0.2 GSAx (3 GA on 3.2 xG) · Sergei Murashov +0.9 GSAx (2 GA on 2.9 xG)');
  expect(r.stars).toEqual(['Sidney Crosby: 2 G, 4 shots, 1 +/-, 17:26 TOI', 'Evgeni Malkin: 2 A, 3 shots, 1 +/-, 17:02 TOI', 'Sergei Murashov: 29 saves on 31 shots (.935)']);
  expect(r.decision).toBe('Win: Sergei Murashov · Loss: Yaroslav Askarov');
  expect(r.pens).toEqual(['SJ 4 PIM · PIT 2 PIM', '2nd 7:57 2 min · high-sticking', '2nd 8:58 2 min bench · delay game - unsucc chlg', '3rd 7:18 2 min · cross checking']);
  expect(r.chart).toMatch(/^5 goals · 6\.1 xG · \d+ on net · \d+ attempts$/);
  expect(r.dots).toBeGreaterThan(50);
  expect(r.byPeriod.away).toEqual({ by:[12, 9, 9, 1], total:31 });
  expect(r.byPeriod.home).toEqual({ by:[10, 12, 9, 2], total:33 });
});

test('PWHL Game Center plays come out in the model\'s shape', async ({ page }) => {
  const r = await page.evaluate(() => {
    const period = n => ({ id:String(n) }), skater = (id, first, last) => ({ id, firstName:first, lastName:last });
    const edwards = skater(330, 'Laila', 'Edwards'), fox = skater(21, 'Taylor', 'Fox');
    const raw = [
      { event:'faceoff', details:{ homePlayer:edwards, visitingPlayer:fox, homeWin:'0', period:period(2), time:'15:00' } },
      { event:'shot', details:{ shooter:edwards, shooterTeamId:'13', period:period(2), time:'16:24', isGoal:true } },
      { event:'goal', details:{ game_goal_id:'500', team:{ id:13 }, period:period(2), time:'16:24', scoredBy:edwards, assists:[skater(9, 'Ava', 'Rinker')], properties:{ isPowerPlay:'1' } } },
      { event:'blocked_shot', details:{ shooter:fox, blocker:edwards, shooterTeamId:'2', period:period(3), time:'2:00' } },
      { event:'penalty', details:{ takenBy:fox, againstTeam:{ id:2 }, description:'Tripping', minutes:'2', period:period(3), time:'4:10' } },
      { event:'goal', details:{ game_goal_id:'501', team:{ id:2 }, period:period(5), time:'0:00', scoredBy:fox, assists:[] } },
    ];
    const plays = pwhlPlays(raw, new Map([['13', '135286'], ['2', '135284']]), '135286', '135284', false);
    const pick = p => ({ kind:p.kind, label:p.label, team:p.team, blockedBy:p.blockedBy, roles:p.players.map(x => `${x.role}:${x.name}`), period:p.period,
      periodType:p.periodType, t:+p.t.toFixed(2), strength:p.strength, penalty:p.penalty, scoring:p.scoring, score:p.score, shootout:p.shootout, text:p.text });
    // the model's helpers read them like ESPN's
    const m = { postseason:false };
    return { plays:plays.map(pick), clocks:plays.map(p => hockeyClk(m, p)), tag:hockeyGoalTag(plays[1]), scores:plays.map(hockeyPlayScore),
      final:pwhlFinalPlays(plays, { final:true, period:5, shootout:true, goals:[1, 0] }) };
  });
  expect(r.plays.map(p => p.kind)).toEqual(['faceoff', 'goal', 'block', 'penalty', 'goal']); // the goal's own shot isn't a second play
  expect(r.plays[0]).toMatchObject({ team:'135284', roles:['winner:Taylor Fox', 'loser:Laila Edwards'], label:'Faceoff', t:35 });
  expect(r.plays[1]).toMatchObject({ team:'135286', roles:['scorer:Laila Edwards', 'assist:Ava Rinker'], strength:'pp', scoring:true, score:{ away:0, home:1 } });
  expect(r.plays[2]).toMatchObject({ team:'135284', blockedBy:'135286', roles:['shooter:Taylor Fox', 'blocker:Laila Edwards'] });
  expect(r.plays[3]).toMatchObject({ team:'135284', penalty:{ min:2, kind:'Minor', name:'Tripping' }, roles:['penalized:Taylor Fox'] });
  expect(r.plays[4]).toMatchObject({ periodType:'so', shootout:true, scoring:false, t:65, score:{ away:0, home:1 }, roles:['scorer:Taylor Fox'] });
  expect(r.clocks).toEqual(['2nd 15:00', '2nd 16:24', '3rd 2:00', '3rd 4:10', 'SO']);
  expect(r.tag).toContain('Power-play goal');
  expect(r.scores).toEqual(['0–0', '0–1', '0–1', '0–1', '']);
  expect(r.final).toBe(true);
});

test('PWHL expected goals: locations in feet, the PWHL\'s own fit, goalies by name, and no misses claimed', async ({ page }) => {
  const r = await page.evaluate(() => {
    const per = n => ({ id:String(n) }), who = (id, lastName) => ({ id, firstName:'A', lastName });
    const shot = (team, x, y, extra = {}) => ({ event:'shot', details:{ shooter:who(team, 'Skater' + team), goalie:who(team === '13' ? 8 : 9, team === '13' ? 'Away' : 'Home'), shooterTeamId:team,
      period:per(1), time:'1:00', isGoal:false, shotType:'Wrist', xLocation:x, yLocation:y, ...extra } });
    const goal = (time, x, y, properties = {}) => [shot('13', x, y, { isGoal:true, time, shotType:'Slap' }),
      { event:'goal', details:{ game_goal_id:time, team:{ id:13 }, period:per(1), time, scoredBy:who('13', 'Skater13'), assists:[], properties, xLocation:x, yLocation:y } }];
    const raw = [shot('13', 507, 150), shot('13', 447, 150), shot('13', 387, 150), ...goal('5:00', 477, 150), ...goal('19:00', 480, 150, { isEmptyNet:'1' }),
      shot('2', 93, 150), shot('2', 93, 72.35), shot('2', null, null),
      { event:'blocked_shot', details:{ shooter:who('2', 'Skater2'), blocker:who('13', 'Skater13'), shooterTeamId:'2', period:per(1), time:'3:00', xLocation:120, yLocation:150 } }];
    const team = (id, abbreviation) => ({ team:{ id, abbreviation, displayName:abbreviation }, score:id === '1' ? 2 : 0 });
    const g = { league:'pwhl', state:'post', ac:'#111', hc:'#222', comp:{ status:{ period:3 } }, away:{ homeAway:'away', ...team('2002', 'MIN') }, home:{ homeAway:'home', ...team('1', 'SJ') }, s:{},
      hockeyPlays:pwhlPlays(raw, new Map([['13', '1'], ['2', '2002']]), '1', '2002', false) };
    const text = html => { const el = document.createElement('div'); el.innerHTML = html; return el.textContent; };
    const ch = nhlChances(g);
    return { spots:g.hockeyPlays.map(p => [p.kind, p.shotType, p.located, p.x, p.y == null ? null : +p.y.toFixed(1)]), by:ch.by, goalies:ch.goalies.map(x => [x.name, x.team, x.faced, x.ga]),
      box:text(nhlChancesBox(g)), chart:text(nhlShots(g)), xg:[pwhlXgOf(20, 0), pwhlXgOf(60, 0), nhlXgOf(60, 0), pwhlXgOf(0, 0), pwhlXgOf(3, 0)], links:/href/.test(nhlChancesBox(g)) };
  });
  expect(r.spots[0]).toEqual(['shot', 'wrist', true, 69, 0]);
  expect(r.spots[3]).toEqual(['goal', 'slap', true, 59, 0]);
  expect(r.spots[6]).toEqual(['shot', 'wrist', true, -69, 22]); // an end-zone faceoff dot
  expect(r.spots[7]).toEqual(['shot', 'wrist', false, null, null]);
  expect(r.by['1']).toMatchObject({ att:5, shots:4, goals:1, hd:1 }); // the empty-net goal is an attempt without xG
  expect(r.by['2002']).toMatchObject({ att:4, shots:2, goals:0, hd:1 });
  expect(r.goalies).toEqual([['A Away', '2002', 4, 1], ['A Home', '1', 2, 0]]);
  expect(r.box).toContain('The PWHL doesn’t list shots that miss the net.');
  expect(r.box).toContain('GSAx');
  expect(r.chart).toContain('on net');
  expect(r.chart).not.toMatch(/attempts|× missed/);
  expect(r.xg[0]).toBeCloseTo(0.131, 2);
  expect(r.xg[1]).toBeGreaterThan(r.xg[2]);
  expect(r.xg[3]).toBe(r.xg[4]); // no runaway at the goal line
});

test('PWHL game pages: the NHL page\'s sections from Game Center\'s box score and plays', async ({ page }) => {
  const r = await page.evaluate(() => {
    const per = n => ({ id:String(n) }), who = (id, firstName, lastName) => ({ id, firstName, lastName });
    const ed = who(330, 'Laila', 'Edwards'), ri = who(9, 'Ava', 'Rinker'), fox = who(21, 'Taylor', 'Fox'), chan = who(35, 'Tia', 'Chan'), bak = who(36, 'Back', 'Up'), roo = who(1, 'Maddie', 'Rooney');
    const sk = (info, stats) => ({ info:{ ...info, position:'C', playerImageURL:'https://assets.leaguestat.com/pwhl/240x240/330.jpg' }, stats:{ goals:0, assists:0, shots:2, hits:1, blockedShots:1, penaltyMinutes:0, plusMinus:0, faceoffAttempts:0, faceoffWins:0, toi:'10:00', ...stats } });
    const raw = { details:{ id:367, final:'1' }, hasShootout:true, periods:[1, 2, 3, 4].map(n => ({ info:{ id:n } })),
      mostValuablePlayers:[{ team:{ id:13 }, player:{ info:chan } }, { team:{ id:2 }, player:{ info:fox } }, { team:{ id:13 }, player:{ info:ed } }],
      homeTeam:{ info:{ id:13, name:'San Jose Sea Lions' }, stats:{ shots:4, goals:1, hits:2, powerPlayGoals:0, powerPlayOpportunities:1, faceoffWinPercentage:60 },
        skaters:[sk(ri, { assists:1, toi:'21:00' }), sk(ed, { goals:1, assists:1, faceoffAttempts:10, faceoffWins:6 })],
        goalies:[{ info:chan, stats:{ saves:18, shotsAgainst:19, goalsAgainst:1, timeOnIce:'65:00' } }, { info:bak, stats:{ saves:0, shotsAgainst:0, goalsAgainst:0, timeOnIce:null } }], goalieLog:[{ info:chan, result:'W' }] },
      visitingTeam:{ info:{ id:2, name:'Minnesota Frost' }, stats:{ shots:19, goals:1, hits:2 }, skaters:[sk(fox, { goals:1 })],
        goalies:[{ info:roo, stats:{ saves:3, shotsAgainst:4, goalsAgainst:1, timeOnIce:'65:00' } }], goalieLog:[{ info:roo, result:'SOL' }] } };
    const T = (id, abbreviation, displayName, homeAway, score) => ({ homeAway, score, team:{ id, abbreviation, displayName } });
    const home = T('1', 'SJ', 'San Jose Sea Lions', 'home', '2'), away = T('2002', 'MIN', 'Minnesota Frost', 'away', '1');
    const box = pwhlBoxScore(raw, '367', home, away);
    const at = (event, period, time, d) => ({ event, details:{ period:per(period), time, ...d } });
    const so = (team, shooter, goalie, isGoal) => ({ event:'shootout', details:{ shooter, goalie, isGoal, shooterTeam:{ id:team } } });
    const feed = [at('goalie_change', 1, '0:00', { goalieComingIn:chan, goalieGoingOut:null, team_id:13 }),
      at('penalty', 1, '5:00', { takenBy:ed, againstTeam:{ id:13 }, description:'Tripping', minutes:'2.00' }),
      at('goal', 1, '6:00', { game_goal_id:'1', team:{ id:13 }, scoredBy:ed, assists:[ri], properties:{ isShortHanded:'1' } }),
      at('goal', 3, '2:00', { game_goal_id:'2', team:{ id:2 }, scoredBy:fox, assists:[], properties:{} }),
      so(2, fox, chan, false), so(13, ed, roo, true), so(2, fox, chan, false), so(13, ri, roo, false), so(2, fox, chan, false), so(13, ri, roo, false), so(2, fox, chan, false), so(13, ri, roo, false), so(2, fox, chan, false)];
    const mk = (raw2, state, comp = {}) => { const s0 = { header:{ season:{ type:2 }, competitions:[{ competitors:[away, home], status:{} }] }, leaders:[] }, p = { box, plays:pwhlPlays(raw2, box.teamIds, '1', '2002', false) };
      const s = pwhlGameData(s0, p);
      return { league:'pwhl', id:'9', state, s, home, away, ac:'#111', hc:'#222', comp:{ ...comp }, ui:NO_UI, officialFinal:state === 'post', pwhl:p, hockeyPlays:p.plays, hockeyNames:pwhlModelNames(s, p), byId:id => [home, away].find(c => c.team.id === String(id)) }; };
    const el = html => { const d = document.createElement('div'); d.innerHTML = html; return d; };
    const heads = html => [...el(html).querySelectorAll('.box > h3')].map(h => h.firstChild.textContent.trim());
    const g = mk(feed, 'post'), m = hockeyGame(g), boxEl = el(renderBox(g)), sum = renderSummary(g);
    const live = (raw2, displayClock, period = 1) => mk(raw2, 'in', { status:{ period, displayClock } });
    const pulled = [feed[0], at('goalie_change', 3, '18:00', { goalieComingIn:null, goalieGoingOut:chan, team_id:13 })];
    const schedule = [['a', 'MIN', '2026-11-01', true], ['b', 'SJ', '2026-12-01', true], ['c', '', '2027-02-01', false]].map(([id, w, date, completed]) => ({ id, date:date + 'T00:00Z', competitions:[{ status:{ type:{ completed, state:completed ? 'post' : 'pre' } },
      competitors:[home, away].map(c => ({ ...c, winner:c.team.abbreviation === w })) }] }));
    return { detail:SPORT_ADAPTERS.hockey.finalDetail(g, 'Final/OT'), noShootout:SPORT_ADAPTERS.hockey.finalDetail(live(feed.slice(0, 3), '1:00'), 'Final/OT'), summary:heads(sum), gamecast:heads(renderGamecast(g)), box:heads(boxEl.innerHTML), links:/#\/p\//.test(sum + boxEl.innerHTML), index:playerNameIndex({ pwhl:g.pwhl }).size,
      stars:m.stars.map(x => [x.id, x.team]), decision:[m.decision.win.name, m.decision.loss.name],
      cols:[...boxEl.querySelectorAll('table')[0].querySelectorAll('th')].map(x => x.textContent), row:[...boxEl.querySelectorAll('tbody tr')].map(tr => tr.cells[0].textContent.trim()),
      so:hockeyShootoutStatus(hockeyShootout(m), hockeySoSides(g)), rounds:hockeyShootout(m).rounds.length, miss:hockeyShootout(m).rounds[0]['2002'].result,
      threeLeft:hockeyShootout({ ...m, plays:m.plays.slice(0, 8) }).over,
      killed:nhlPowerPlay(live(feed.slice(0, 2), '14:30'))?.pp.abbr, jailbreak:nhlPowerPlay(live(feed.slice(0, 3), '13:50')),
      net:nhlEmptyNets(live(pulled, '1:30', 3)).map(t => t.abbr), netIn:nhlEmptyNets(live(feed.slice(0, 1), '19:00')).length,
      pregame:heads(renderPreview({ ...g, comp:{ date:'2026-12-30T00:00Z' }, st:{}, s:{ ...g.s, seasonseries:[pwhlSeries(schedule, '2002', '1', () => 'SJ')] } })), series:pwhlSeries(schedule, '2002', '1', id => ({ 1:'SJ', 2002:'MIN' })[id]),
      eventStatus:pwhlSeries([{ ...schedule[1], status:schedule[1].competitions[0].status, competitions:[{ competitors:schedule[1].competitions[0].competitors }] }], '2002', '1', () => 'SJ'), stats:Object.fromEntries(box.teams[0].statistics.map(x => [x.name, x.displayValue])) };
  });
  expect(r.summary).toEqual(['Three stars', 'Shootout', 'In-game insights', 'Scoring summary', 'Shootout summary', 'Penalties', 'Top performers']); // (no shot locations here, so no Chances)
  expect(r.gamecast).toEqual(expect.arrayContaining(['Latest plays', 'Key stats', 'Scoring summary', 'Shootout summary', 'Penalties', 'Top performers']));
  expect([r.detail, r.noShootout]).toEqual(['Final/SO', 'Final/OT']);
  expect(r.box[0]).toBe('Three stars');
  expect(r.links).toBe(false);
  expect(r.index).toBe(0); // HockeyTech ids have no player page
  expect(r.stars).toEqual([['ht35', '1'], ['ht21', '2002'], ['ht330', '1']]);
  expect(r.decision).toEqual(['Tia Chan', 'Maddie Rooney']);
  expect(r.cols).toEqual(['Skaters', 'G', 'A', 'PTS', '+/-', 'S', 'HIT', 'BLK', 'PIM', 'FO%', 'TOI']);
  expect(r.row.some(x => /T\. Chan.*W/.test(x))).toBe(true);
  expect(r.row.some(x => /M\. Rooney.*OTL/.test(x))).toBe(true);
  expect(r.row.some(x => /B\. Up/.test(x))).toBe(false); // the backup didn't play
  expect(r.rounds).toBe(5);
  expect(r.so).toBe('SJ wins 1–0 in 5 rounds');
  expect(r.miss).toBe('No goal');
  expect(r.threeLeft).toBe(false); // five rounds, not three
  expect(r.killed).toBe('MIN');
  expect(r.jailbreak).toBeNull(); // the shorthanded goal ended the penalty
  expect(r.net).toEqual(['SJ']);
  expect(r.netIn).toBe(0);
  expect(r.series).toMatchObject({ summary:'Series tied 1-1', totalCompetitions:3 });
  expect(r.eventStatus).toMatchObject({ summary:'SJ leads series 1-0', events:[{ statusType:{ completed:true } }] }); // status on the event
  expect(r.pregame).toEqual(['Game info', 'Season series']); // tonight's leaders aren't the season's
  expect(r.stats).toMatchObject({ blockedShots:'2', shotsTotal:'4', faceoffPercent:'60' });
});

// Hockey features read the model, never ESPN's summary: keep it that way
test('NHL feature code reads the hockey model, not ESPN\'s summary', () => {
  const fs = require('fs'), path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'nhl-live.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  // the lines loader reads ESPN's separate core play feed (d.items), which is its own data source
  const espn = [/\bg\.s\./, /\.type\?\.text/, /\.participants\b/, /\.coordinate\b/, /\.scoringPlay\b/, /\.boxscore\b/, /\.featuredAthletes\b/, /\bperiod\?\.number\b/];
  const hits = espn.filter(re => src.split('\n').some(line => re.test(line) && !/\bd\.items\b|\bp\.personnel\b/.test(line)));
  expect(hits.map(String)).toEqual([]);
});

test('insights: a team finishing well and the other goalie allowing more than expected are one story, unless he was pulled', async ({ page }) => {
  const r = await page.evaluate(([s0, mk]) => {
    const g = eval(mk)(s0), sj = String(g.away.team.id), pit = String(g.home.team.id);
    g.byId = id => [g.away, g.home].find(c => String(c.team.id) === String(id));
    const by = { [sj]:{ att:30, evAtt:20, evAdj:20, xg:1.7, hd:3, shots:20, goals:4 }, [pit]:{ att:30, evAtt:20, evAdj:20, xg:2.7, hd:3, shots:20, goals:1 } };
    const real = nhlChances, run = goalies => { window.nhlChances = () => ({ by, goalies, shot:new Map(), dir:{} });
      const el = document.createElement('div'); el.innerHTML = nhlInsights(g); window.nhlChances = real;
      return [...el.querySelectorAll('li')].map(li => li.textContent).filter(t => /finishing|more than expected/.test(t)); };
    // one PIT goalie faced every SJ shot: the same numbers twice
    const one = run([{ id:'1', name:'Tristan Jarry', team:pit, xga:1.7, ga:4, faced:20 }, { id:'2', name:'Yaroslav Askarov', team:sj, xga:2.7, ga:1, faced:20 }]);
    // PIT pulled him after 3: SJ's finishing covers both goalies, so both lines say something
    const two = run([{ id:'1', name:'Tristan Jarry', team:pit, xga:1.0, ga:3, faced:12 }, { id:'3', name:'Alex Nedeljkovic', team:pit, xga:0.7, ga:1, faced:8 },
      { id:'2', name:'Yaroslav Askarov', team:sj, xga:2.7, ga:1, faced:20 }]);
    return { one, two };
  }, [final, asGame()]);
  expect(r.one).toEqual(['Tristan Jarry (PIT) has allowed 2.3 more than expected (4 on 1.7 xG).']);
  expect(r.two).toEqual(expect.arrayContaining(['Tristan Jarry (PIT) has allowed 2.0 more than expected (3 on 1.0 xG).', 'SJ is finishing well: 4 goals on 1.7 expected.']));
});

test('Goalies card once the game is on: who started, who came on in relief, tonight\'s saves', async ({ page }) => {
  const r = await page.evaluate(([s0, mk]) => {
    const s = JSON.parse(JSON.stringify(s0));
    // a relief goalie for SJ, as ESPN lists one in the box score
    const sjBox = s.boxscore.players.find(p => p.team.abbreviation === 'SJ').statistics.find(x => x.name === 'goalies');
    const keys = sjBox.keys, row = Object.fromEntries(keys.map(k => [k, '0']));
    Object.assign(row, { shotsAgainst:'4', saves:'4', savePct:'1.000', timeOnIce:'7:30' });
    sjBox.athletes.push({ athlete:{ id:'999', displayName:'Relief Goalie' }, stats:keys.map(k => row[k]) });
    const g = eval(mk)(s);
    const el = document.createElement('div'); el.innerHTML = nhlGoalies(g);
    const cols = [...el.querySelectorAll('.two > div')].map(c => [...c.querySelectorAll('li')].map(li =>
      [li.querySelector('.nm').textContent, li.querySelector('.tagx')?.textContent || '', li.querySelector('.meta').textContent]));
    const pre = { ...g, state:'pre', nx:{ roster:{ [g.away.team.id]:[{ playerId:'1', starter:true }] }, logs:{}, players:{} }, s:{ ...s, goalies:{ awayTeam:{ athletes:[{ id:'1', displayName:'A Goalie', statistics:[] }] }, homeTeam:{ athletes:[] } } } };
    const preEl = document.createElement('div'); preEl.innerHTML = nhlGoalies(pre);
    // the starter pulled after goals, before any play names him: the reliever's first save mustn't make him the starter
    const m = hockeyGame(g), pit = String(g.home.team.id), sj = String(g.away.team.id);
    const askarov = m.goalies[sj].find(x => x.name === 'Yaroslav Askarov').id;
    const firstNamed = m.plays.findIndex(p => p.players.some(x => x.role === 'goalie' && x.id === askarov));
    const pulled = { ...m, plays:[{ kind:'goal', team:pit, players:[], shootout:false }, { kind:'goal', team:pit, players:[], shootout:false },
      ...m.plays.slice(firstNamed).map(p => ({ ...p, players:p.players.map(x => x.id === askarov ? { ...x, id:'999' } : x) }))] };
    const unknown = hockeyStarter(pulled, sj);
    return { cols, unknown, preTags:preEl.querySelectorAll('.tagx').length, preName:preEl.querySelector('.nm')?.textContent };
  }, [final, asGame()]);
  // SJ is the away team (first column without Local bias favoring either here)
  const sj = r.cols.find(c => c.some(x => x[0] === 'Yaroslav Askarov')), pit = r.cols.find(c => c !== sj);
  expect(sj).toEqual([['Yaroslav Askarov', 'Started', 'Tonight: 30/33 saves (.909) · 63:05 TOI'], ['Relief Goalie', 'In relief', 'Tonight: 4/4 saves (1.000) · 7:30 TOI']]);
  expect(pit).toEqual([['Sergei Murashov', 'Started', 'Tonight: 29/31 saves (.935) · 63:05 TOI']]);
  expect(r.unknown).toBeNull();
  // before the game: no starter badge (ESPN never sets it), just the goalies
  expect(r.preName).toBe('A Goalie');
  expect(r.preTags).toBe(0);
});

// ESPN's goalie list for a game comes from season stats: an injured goalie stays on it and a new one is missing
test('Goalies card before the game: the roster and injuries decide who is listed', async ({ page }) => {
  const r = await page.evaluate(([s0, mk]) => {
    const g0 = eval(mk)(JSON.parse(JSON.stringify(s0))), sj = String(g0.away.team.id);
    const stats = o => Object.entries(o).map(([name, displayValue]) => ({ name, displayValue }));
    const ask = { id:'1', displayName:'Yaroslav Askarov', statistics:stats({ games:'27', wins:'10', losses:'12', overtimeLosses:'2', savePct:'.887', avgGoalsAgainst:'3.35', shutouts:'0' }) };
    const ned = { id:'2', displayName:'Alex Nedeljkovic', statistics:stats({ games:'18', wins:'11' }) };
    const G = (id, name, injury = '') => ({ id, name, pos:'G', injury });
    const run = ({ status = 'Injured Reserve', back = '2027-01-09', roster, goalieSeason = { 3:{} } }) => {
      const s = { ...g0.s, goalies:{ awayTeam:{ athletes:[ask, ned] }, homeTeam:{ athletes:[] } },
        injuries:[{ team:{ id:sj }, injuries:status ? [{ athlete:{ id:'1', displayName:'Yaroslav Askarov' }, status, details:{ returnDate:back } }] : [] }] };
      const g = { ...g0, s, state:'pre', comp:{ ...g0.comp, date:'2026-12-30T02:30Z' }, nx:{ roster:{}, logs:{}, players:{}, goalies:roster ? { [sj]:roster } : {}, goalieSeason } };
      const el = document.createElement('div'); el.innerHTML = nhlGoalies(g);
      return [...el.querySelectorAll('li')].map(li => [li.querySelector('.nm').textContent, li.querySelector('.tagx')?.textContent || '', li.querySelector('.meta').textContent.split(' · ')[0]]);
    };
    const all = [G('1', 'Yaroslav Askarov', 'Injured Reserve'), G('3', 'Eric Comrie'), G('2', 'Alex Nedeljkovic')];
    return {
      tonight:run({ roster:all }), noRoster:run({}), rosterOnly:run({ status:'', roster:all }),
      backInTime:run({ back:'2026-12-29', roster:all }), dayToDay:run({ status:'Day-To-Day', roster:all }),
      sentDown:run({ status:'', roster:[G('1', 'Yaroslav Askarov'), G('3', 'Eric Comrie')] }),
      played:run({ roster:all, goalieSeason:{ 3:{ games:4 } } }), failed:run({ roster:all, goalieSeason:{ 3:null } }),
      allOut:run({ roster:[G('1', 'Yaroslav Askarov', 'Injured Reserve'), G('2', 'Alex Nedeljkovic', 'Out')] }),
    };
  }, [final, asGame()]);
  const ask = tag => ['Yaroslav Askarov', tag, '27 GP'], ned = ['Alex Nedeljkovic', '', '18 GP'], com = ['Eric Comrie', '', 'No NHL games this season'];
  expect(r.tonight).toEqual([ned, com]);
  expect(r.noRoster).toEqual([ned]); // the injury list alone still takes Askarov out
  expect(r.rosterOnly).toEqual([ned, com]);
  expect(r.backInTime).toEqual([ask('Injured Reserve'), ned, com]);
  expect(r.dayToDay).toEqual([ask('Day-To-Day'), ned, com]);
  expect(r.sentDown).toEqual([ask(''), com]);
  expect(r.played[1]).toEqual(['Eric Comrie', '', '4 GP']);
  expect(r.failed[1]).toEqual(['Eric Comrie', '', 'Season stats unavailable']);
  expect(r.allOut).toEqual([ask('Injured Reserve'), ['Alex Nedeljkovic', 'Out', '18 GP']]);
});

// ESPN logs challenges and reviews as stoppages. An overturned goal is taken out of the plays; a goal that stands stays,
// at the same moment as the challenge.
test('challenges and reviews: an overturned goal in the scoring summary, a challenged goal that stands, the plays', async ({ page }) => {
  const r = await page.evaluate(([s0, mk]) => {
    const s = JSON.parse(JSON.stringify(s0)), P = s.plays;
    const stop = (id, i, text) => P.splice(i, 0, { ...P[i - 1], id, sequenceNumber:String(Number(P[i - 1].sequenceNumber) + 0.5), type:{ text:'Stoppage', abbreviation:'stoppage' },
      text, scoringPlay:false, team:undefined, participants:[], coordinate:undefined });
    // after SJ's Stenberg goal (2nd, 10:55): PIT (home) challenges for offside, the goal stands, and PIT takes a minor
    const at = P.findIndex(p => /Stenberg Goal/.test(p.text)) + 1;
    stop('c1', at, 'Challenge Hm - off-side - goal');
    const unsucc = P.find(p => /Unsucc/.test(p.text));
    P.splice(at + 1, 0, { ...unsucc, id:'pen1', sequenceNumber:P[at].sequenceNumber + '1', period:P[at].period, clock:P[at].clock });
    // SJ's Smith goal (1st, 19:07) was waved off on the ice: SJ challenges, and it counts (no minor)
    stop('c5', P.findIndex(p => /Will Smith Goal/.test(p.text)) + 1, 'Challenge Vis - goal interference - goal');
    // 3rd period: SJ (visitors) challenge a PIT goal for goaltender interference: no goal, and ESPN drops the goal
    stop('c2', P.findIndex(p => p.period.number === 3 && p.clock.displayValue === '5:19') + 1 || 200, 'Challenge Vis - goal interference - no goal');
    // the league's own review, and a video review with no goal at that moment (a high stick)
    stop('c3', 40, 'Challenge League - missed stoppage - no goal');
    stop('c4', 60, 'Video Review');
    const g = eval(mk)(s);
    g.byId = id => [g.away, g.home].find(c => String(c.team.id) === String(id));
    const m = hockeyGame(g), text = h => { const el = document.createElement('div'); el.innerHTML = h; return el; };
    const summary = text(hockeyScoringSummary(g)), plays = text(hockeyPlaysTab(g, false));
    const row = li => li.querySelector('.txt').textContent;
    return {
      reviews:hockeyReviews(m).map(x => [x.play.id, x.challenger, x.league, x.reason, x.goal, x.goalPlay?.text.slice(0, 13) || null, x.team]),
      summary:[...summary.querySelectorAll('li')].map(li => `${li.querySelector('.clk').textContent} ${row(li)}${li.classList.contains('overturned') ? ' [off]' : ''}`),
      plays:[...plays.querySelectorAll('li.review')].map(li => `${li.querySelector('.clk').textContent} ${row(li)}`),
      stoppages:[...plays.querySelectorAll('li')].filter(li => /Puck in Benches/.test(li.textContent)).length,
    };
  }, [final, asGame()]);
  expect(r.reviews).toEqual([
    ['c3', '', true, 'missed stoppage', 'overturned', null, ''],
    ['c4', '', false, '', null, null, ''],
    ['c5', '18', false, 'goal interference', 'awarded', 'Will Smith Go', '18'],
    // recorded: PIT challenged its own goal, waved off for goaltender interference; it failed (a delay-of-game minor)
    ['401892871000000240', '16', false, 'goal interference', 'waved-off', null, '16'],
    ['c1', '16', false, 'off-side', 'stands', 'Ivar Stenberg', '18'],
    ['c2', '18', false, 'goal interference', 'overturned', null, '16'],
  ]);
  expect(r.summary.filter(x => /overturned|stands|waved off|awarded/.test(x))).toEqual([
    expect.stringMatching(/^1st \d+:\d\d No goalGoal overturned: League review for missed stoppage \[off\]$/),
    expect.stringMatching(/^1st 19:07 Will Smith Goal .*SJ challenge for goaltender interference: goal awarded$/),
    '2nd 8:58 No goalPIT goal stays waved off: PIT challenge for goaltender interference [off]',
    '2nd 10:55 Power-play goalIvar Stenberg Goal (10) Wrist Shot, assists: Alexander Wennberg (7), Macklin Celebrini (26)PIT challenge for offside: the goal stands',
    expect.stringMatching(/^3rd \d+:\d\d No goalPIT goal overturned: SJ challenge for goaltender interference \[off\]$/),
  ]);
  expect(r.plays).toEqual([
    expect.stringMatching(/League review for missed stoppage$/),
    expect.stringMatching(/^1st \d+:\d\d ReviewVideo review$/),
    '1st 19:07 ReviewSJ goal awarded: SJ challenge for goaltender interference',
    '2nd 8:58 No goalPIT goal stays waved off: PIT challenge for goaltender interference',
    '2nd 10:55 ReviewSJ goal stands: PIT challenge for offside',
    expect.stringMatching(/SJ challenge for goaltender interference$/),
  ]);
  expect(r.stoppages).toBe(0); // other stoppages stay out
});

// The goalies of record: ESPN's once it names them; until then the one in net when the winner went ahead for good
test('goalie decisions: ESPN\'s, or worked out before ESPN names them, a relief goalie included; W and OTL in the box', async ({ page }) => {
  const r = await page.evaluate(([s0, mk]) => {
    const decide = s => { const g = eval(mk)(s); g.state = 'post'; return hockeyDecision(hockeyGame(g), true); };
    const named = decide(JSON.parse(JSON.stringify(s0)));
    // ESPN hasn't named them yet
    const s = JSON.parse(JSON.stringify(s0)), comp = s.header.competitions[0];
    comp.status.featuredAthletes = comp.status.featuredAthletes.filter(f => !/Goalie$/.test(f.name));
    const worked = decide(s);
    // SJ's starter pulled in the 3rd: the relief goalie faced Crosby's overtime winner
    const sjBox = s.boxscore.players.find(p => p.team.abbreviation === 'SJ').statistics.find(x => x.name === 'goalies');
    const row = Object.fromEntries(sjBox.keys.map(k => [k, '0']));
    Object.assign(row, { shotsAgainst:'6', saves:'5', timeOnIce:'25:00' });
    sjBox.athletes.push({ athlete:{ id:'999', displayName:'Relief Goalie', shortName:'R. Goalie' }, stats:sjBox.keys.map(k => row[k]) });
    for (const p of s.plays) if (p.period.number >= 3) for (const x of p.participants || []) if (x.athlete?.id === '4697394') x.athlete = { id:'999', displayName:'Relief Goalie' };
    const relief = decide(JSON.parse(JSON.stringify(s))); // a new summary, as a refresh brings (the model is kept per summary)
    // the same overtime final in the playoffs: the loss is an L
    const playoff = JSON.parse(JSON.stringify(s0)); playoff.header.season.type = 3;
    const playoffOt = decide(playoff).ot;
    // no play-by-play: the status still says it went to overtime
    const bare = JSON.parse(JSON.stringify(s0)); bare.plays = [];
    const bareOt = decide(bare).ot;
    // the plays miss PIT's goals: no winning goal to go by, so SJ's two goalies leave the loss unknown (PIT's only goalie keeps the win)
    const gaps = JSON.parse(JSON.stringify(s)); gaps.plays = gaps.plays.filter(p => !(p.scoringPlay && p.team?.id === '16' && p.period.number < 4));
    gaps.header.competitions[0].status.featuredAthletes = gaps.header.competitions[0].status.featuredAthletes.filter(f => !/Goalie$/.test(f.name));
    const gapsDec = decide(gaps);
    const gapped = [gapsDec.win?.name ?? null, gapsDec.loss?.name ?? null];
    // around the winning goal: the same goalie named on both sides, a change in between, none named before it
    const at = (order, gwg) => {
      const m = { goalies:{ A:[{ id:'s', name:'Starter', toi:'30:00' }, { id:'r', name:'Reliever', toi:'30:00' }] },
        plays:order.map(id => id === 'G' ? { kind:'goal', team:'B', players:[] } : { kind:'shot', team:'B', players:[{ role:'goalie', id }] }) };
      return hockeyGoalieAt(m, 'A', order.indexOf('G'))?.name ?? null;
    };
    const around = { same:at(['s', 'G', 's', 'r']), change:at(['s', 'G', 'r']), noneBefore:at(['G', 'r']), finished:at(['s', 'r', 'G']) };
    // the box score tags them
    const g = eval(mk)(JSON.parse(JSON.stringify(s0))); g.state = 'post';
    g.byId = id => [g.away, g.home].find(c => String(c.team.id) === String(id));
    const el = document.createElement('div'); el.innerHTML = renderBox(g);
    const tags = [...el.querySelectorAll('.dec')].map(t => `${t.closest('td').querySelector('a, span').textContent} ${t.textContent}`);
    return { named, worked, relief:[relief.win.name, relief.loss.name, relief.ot], tags, around, playoffOt, bareOt, gapped };
  }, [final, asGame()]);
  const W = { id:'5188366', name:'Sergei Murashov', team:'16' }, L = { id:'4697394', name:'Yaroslav Askarov', team:'18' };
  expect(r.named).toEqual({ win:W, loss:L, ot:true });
  expect(r.worked).toEqual({ win:W, loss:L, ot:true });
  expect(r.relief).toEqual(['Sergei Murashov', 'Relief Goalie', true]);
  expect(r.tags).toEqual(['Y. Askarov OTL', 'S. Murashov W']);
  // a goal names no goalie: with a change around it, or nobody named before it, it's left unknown until ESPN says
  expect(r.playoffOt).toBe(false);
  expect(r.bareOt).toBe(true);
  expect(r.gapped).toEqual(['Sergei Murashov', null]);
  expect(r.around).toEqual({ same:'Starter', change:null, noneBefore:null, finished:'Reliever' });
});

// Milestones after the final: career totals from before the game, whether or not ESPN has added tonight's game yet
test('milestones after the final: career totals before tonight, and a relief goalie\'s 100th win', async ({ page }) => {
  const r = await page.evaluate(async ([s0, mk]) => {
    const g = eval(mk)(JSON.parse(JSON.stringify(s0))); g.state = 'post';
    // ESPN's core feed, stubbed: a season of `games`, an event log of `played` games (tonight's included)
    const real = window.getJSON, feed = { games:10, played:11, last:'401' };
    const ev = (i, n) => ({ played:true, event:{ $ref:`https://sports.core.api.espn.com/v2/sports/hockey/leagues/nhl/events/${i === n - 1 ? feed.last : '300' + i}?lang=en` } });
    window.getJSON = async url => /\/eventlog/.test(url) ? { events:{ items:Array.from({ length:feed.played }, (_, i) => ev(i, feed.played)) } }
      : { splits:{ categories:[{ stats:[{ name:'games', value:feed.games }] }] } };
    const career = { games:233, wins:99, shutouts:9 }, tonight = { games:1, wins:1, shutouts:0 };
    const notYet = await nhlCareerBefore('1', career, tonight, 2027, 2, '401');
    feed.games = 11; const added = await nhlCareerBefore('1', { games:234, wins:100, shutouts:9 }, tonight, 2027, 2, '401');
    const later = await nhlCareerBefore('1', career, tonight, 2027, 2, '40'); // an older final: he has played since
    feed.games = 8; const unsure = await nhlCareerBefore('1', career, tonight, 2027, 2, '401');
    window.getJSON = real;
    // Murashov won tonight: 99 career wins before it
    const m = hockeyGame(g), pit = '16', row = id => ({ id, name:'Sergei Murashov', pos:'G', vals:{ games:{ value:20 }, wins:{ value:12 } } });
    g.nx = { playersDone:true, roster:{}, players:{ [pit]:{ goalkeeping:[row('5188366')] }, 18:{} }, career:{ 5188366:{ games:233, wins:99, shutouts:9 } } };
    g.s.injuries = [];
    const list = nhlMilestoneList(g).map(x => `${x.name}: ${x.text}`);
    // a final whose plays are missing: the box score's goals against still rule out a shutout
    const bare = JSON.parse(JSON.stringify(s0)); bare.plays = [];
    const gb = eval(mk)(bare); gb.state = 'post';
    const noPlays = Object.values(nhlTonight(gb)).filter(x => 'shutouts' in x).map(x => x.shutouts);
    return { notYet, added, later, unsure, list, tonight:nhlTonight(g)['5188366'], noPlays };
  }, [final, asGame()]);
  expect(r.notYet).toEqual({ games:233, wins:99, shutouts:9 });   // not added yet: as they are
  expect(r.added).toEqual({ games:233, wins:99, shutouts:9 });    // added: tonight comes back out
  expect(r.unsure).toBeNull();
  expect(r.later).toBeNull();
  expect(r.tonight).toMatchObject({ games:1, wins:1, shutouts:0 });
  expect(r.noPlays).toEqual([0, 0]);
  expect(r.list).toEqual(['Sergei Murashov: Reached 100 career wins tonight']); // 66 games from 300 is too far off to list
});
