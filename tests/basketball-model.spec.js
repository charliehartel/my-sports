const { test, expect } = require('./helpers');
const nba = require('./fixtures/nba-overtime.json'); // Orlando at Golden State
const wnba = require('./fixtures/wnba-overtime.json'); // Golden State at Portland

const games = [
  {
    league:'nba', summary:nba, teams:[['ORL', 'away', 119], ['GS', 'home', 126]],
    periodStart:'12:00', overtimeStart:2880, end:3180, fractional:'401909942851', secondsLeft:54.1,
    scoring:126, fieldGoals:[86, 196], overtime:[7, 16], goldenState:[5, 7],
    overtimeTallies:['ORL 2/9 FG · 2/5 3PT', 'GS 5/7 FG · 1/1 3PT'],
  },
  {
    league:'wnba', summary:wnba, teams:[['GS', 'away', 82], ['POR', 'home', 90]],
    periodStart:'10:00', overtimeStart:2400, end:2700, fractional:'401857212648', secondsLeft:57.3,
    scoring:99, fieldGoals:[55, 140], overtime:[4, 17], goldenState:[1, 11],
    overtimeTallies:['GS 1/11 FG · 1/5 3PT', 'POR 3/6 FG · 1/2 3PT'],
  },
];

for (const game of games) {
  const { league, summary } = game;
  test(`${league} model preserves scores, overtime timing and scoring plays from a recorded game`, async ({ page }) => {
    await page.goto('/#/changelog');
    const r = await page.evaluate(({ summary, league, fractional }) => {
      const m = basketballFromEspn(summary, league);
      return {
        teams:m.teams.map(t => [t.abbr, t.side, t.score]), status:m.status,
        first:m.plays[0], overtime:m.plays.find(p => p.period === 5),
        fractional:m.plays.find(p => p.id === fractional), lastScore:m.plays.at(-1).score,
        scored:m.scoringPlays.length, freeThrow:m.scoringPlays.find(p => p.shot?.attemptedPoints === 1),
      };
    }, { summary, league, fractional:game.fractional });
    expect(r.teams).toEqual(game.teams);
    expect(r.first).toMatchObject({ period:1, clock:game.periodStart, elapsedSeconds:0, score:{ away:0, home:0 }, shot:null });
    expect(r.overtime).toMatchObject({ period:5, clock:'5:00', remainingSeconds:300, elapsedSeconds:game.overtimeStart });
    expect(r.fractional.remainingSeconds).toBe(game.secondsLeft);
    expect(r.fractional.elapsedSeconds).toBeCloseTo(game.end - game.secondsLeft);
    expect(r.status).toMatchObject({ state:'post', period:5, clock:'0.0', remainingSeconds:0, elapsedSeconds:game.end });
    expect(r.lastScore).toEqual({ away:game.teams[0][2], home:game.teams[1][2] });
    expect(r.scored).toBe(game.scoring);
    expect(r.freeThrow).toMatchObject({ scoring:true, points:1, shot:{ attemptedPoints:1, made:true, location:null } });
  });

  test(`${league} Gamecast shot chart filters the recorded field goals by period and team`, async ({ page }) => {
    const live = structuredClone(summary), comp = live.header.competitions[0];
    comp.status = { period:5, displayClock:'0:01', type:{ state:'in', name:'STATUS_IN_PROGRESS', shortDetail:'0:01 - OT' } };
    await page.route(/(?:site|site\.web|sports\.core)\.api\.espn\.com/, route => route.fulfill({
      headers:{ 'access-control-allow-origin':'*' }, json:{},
    }));
    await page.route(/\/summary\?event=/, route => route.fulfill({ json:live }));
    await page.goto(`/?view=bayarea#/g/${league}/${live.header.id}`);
    const box = page.locator('.box').filter({ has:page.getByRole('heading', { name:'Shot chart', exact:true }) });
    const svg = box.getByRole('img', { name:/^Shot chart:/ });
    const names = ([made, attempted]) => `Shot chart: ${made} of ${attempted} shots made`;
    await expect(svg).toHaveAccessibleName(names(game.fieldGoals));
    await box.getByRole('button', { name:'OT', exact:true }).click();
    await expect(svg).toHaveAccessibleName(names(game.overtime));
    await expect(box.locator('.stally')).toHaveText(game.overtimeTallies);
    await box.getByRole('button', { name:'GS', exact:true }).click();
    await expect(svg).toHaveAccessibleName(names(game.goldenState));
    await expect(svg.locator('title')).toHaveCount(game.goldenState[1]);
    await expect(box.locator('.stally')).toHaveText(game.overtimeTallies);
  });
}

test('partial basketball feeds omit bogus shot locations and retain distinct plays', async ({ page }) => {
  await page.goto('/#/changelog');
  const r = await page.evaluate(() => {
    const base = { shootingPlay:true, period:{ number:'1' }, clock:{ displayValue:'10:00' }, team:{ id:9 }, awayScore:0 };
    const first = { ...base, id:'three', text:'Misses a three-point jumper', coordinate:{ x:'3', y:0 } };
    const summary = { plays:[
      first, { ...first },
      { ...base, id:'sentinel', coordinate:{ x:-214748340, y:-214748365 } },
      { ...base, id:'unknown', coordinate:{ x:null, y:' ' } },
      { ...base, id:'free', shootingPlay:true, scoringPlay:true, type:{ text:'Free Throw' }, coordinate:{ x:25, y:17 } },
      { id:'second-overtime', period:{ number:6 }, clock:{ displayValue:'4:59.5' } },
      { text:'Unidentified play' }, { text:'Another unidentified play' },
    ] };
    const g = { s:summary, league:'nba' }, model = basketballGame(g);
    return {
      plays:model.plays, cache:basketballGame(g) === model, refresh:basketballGame({ ...g, s:{ ...summary } }) !== model,
      wnba:basketballFromEspn(summary, 'wnba').plays[0].elapsedSeconds,
    };
  });
  expect(r.plays).toHaveLength(7);
  expect(r.plays[0]).toMatchObject({ id:'three', teamId:'9', elapsedSeconds:120, score:{ away:0, home:null },
    shot:{ attemptedPoints:3, made:false, location:{ x:3, y:0 } } });
  expect(r.plays.slice(1, 4).map(p => p.shot.location)).toEqual([null, null, null]);
  expect(r.plays[4]).toMatchObject({ period:6, remainingSeconds:299.5, elapsedSeconds:3180.5 });
  expect(r.plays.at(-1)).toMatchObject({ id:null, period:null, clock:null, elapsedSeconds:null, shot:null });
  expect([r.cache, r.refresh, r.wnba]).toEqual([true, true, 0]);
});

// Basketball features read the model, never ESPN's raw plays: keep it that way
test('basketball feature code reads the basketball model, not ESPN\'s plays', () => {
  const fs = require('fs'), path = require('path');
  const source = file => fs.readFileSync(path.join(__dirname, '..', 'js', file), 'utf8');
  const body = (src, name) => { const i = src.search(new RegExp(`^function ${name}\\(`, 'm')); if (i < 0) return null;
    const j = src.indexOf('\n}\n', i); return src.slice(i, j + 2).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); };
  const fns = [['insights.js', 'nbaLive'], ['insights.js', 'ballRuns'], ['insights.js', 'nbaShots'], ['game.js', 'basketballBreak'],
    ['game.js', 'basketballTimeoutLength'], ['game-tabs.js', 'basketballPlayRow']];
  const espn = [/\bg\.s\./, /\.type\?\.text/, /\.scoringPlay\b/, /\.scoreValue\b/, /\bperiod\?\.number\b/, /\bclock\?\.displayValue\b/, /\bp\.team\?\.id\b/];
  const found = fns.flatMap(([file, name]) => { const b = body(source(file), name);
    return b == null ? [`${name} missing`] : espn.filter(re => re.test(b)).map(re => `${name}: ${re}`); });
  // the play-by-play tab's and Gamecast's basketball branches too
  const branch = (file, start) => { const src = source(file), i = src.indexOf(start); return i < 0 ? '' : src.slice(i, src.indexOf('\n  }', i)); };
  for (const [file, start] of [['game-tabs.js', "  if (fam(g.league) === 'nba') {\n    const all"], ['game.js', "  if (fam(g.league) === 'nba') {\n    // NBA: 7 a game"]]) {
    const b = branch(file, start);
    if (!b) found.push(`${file} basketball branch missing`);
    found.push(...espn.filter(re => re.test(b)).map(re => `${file} branch: ${re}`));
  }
  expect(found).toEqual([]);
});

test('basketball features on the model: a recorded NBA game, as the game page draws it', async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  const r = await page.evaluate(s0 => {
    const at = cut => {
      const s = JSON.parse(JSON.stringify(s0)), comp = s.header.competitions[0];
      if (cut) {
        s.plays = s.plays.slice(0, cut);
        const last = s.plays.at(-1);
        comp.status = { ...comp.status, period:last.period.number, displayClock:last.clock.displayValue, type:{ ...comp.status.type, state:'in', completed:false, name:'STATUS_IN_PROGRESS' } };
      }
      const side = h => comp.competitors.find(c => c.homeAway === h), away = side('away'), home = side('home');
      return { league:'nba', state:comp.status.type.state, st:comp.status.type, s, comp, away, home, byId:id => [away, home].find(c => String(c.team.id) === String(id)) };
    };
    const text = html => { const el = document.createElement('div'); el.innerHTML = html; return el; };
    const final = at(0);
    view.s = final.s; view.period = 'all'; view.fresh = new Set();
    const pbp = text(renderPlays(final));
    view.period = '5';
    const ot = text(renderPlays(final));
    view.period = 'all';
    const live = at(300); view.s = live.s;
    const last = text(nbaLive(live)).querySelector('.lastplay').textContent.replace(/\s+/g, ' ').trim();
    const recent = [...text(recentPlays(live)).querySelectorAll('li .txt')].map(x => x.textContent);
    const timeout = at(32); view.s = timeout.s; view.breakSeen = {};
    const brk = breakInfo(timeout);
    view.s = null;
    return { rows:pbp.querySelectorAll('li').length, plays:basketballGame(final).plays.length, chips:[...pbp.querySelectorAll('.chip')].map(b => b.textContent),
      otRows:ot.querySelectorAll('li').length, otFirst:ot.querySelector('li .clk').textContent, last, recent:recent.length, brk:[brk.kind, brk.secs] };
  }, nba);
  expect(r.rows).toBe(r.plays);
  expect(r.chips).toEqual(['All', 'Q1', 'Q2', 'Q3', 'Q4', 'OT']);
  expect(r.otRows).toBeGreaterThan(20);
  expect(r.otFirst).toBe('OT 5:00');
  expect(r.last).toBe('Last play · Q3 6:52Georges Niang enters the game for Brandin Podziemski'); // label and text are separate lines on screen
  expect(r.recent).toBe(8);
  expect(r.brk).toEqual(['ORL timeout', 165]); // a full timeout, the first of the period, on local TV
});
