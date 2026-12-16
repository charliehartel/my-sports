// The soccer game model, built from recorded MLS and NWSL matches (tests/fixtures/mls-*.json, nwsl-final.json, from
// scripts/record-fixture.mjs): ESPN's commentary and key events merged into one list of plays.
const { test, expect } = require('./helpers');
const ownGoals = require('./fixtures/mls-own-goals.json');     // LAFC 1, SJ 4: two own goals, one each way
const penalty = require('./fixtures/mls-penalty-red.json');    // SJ 5, ATX 1: a penalty, a red card, a brace
const nwsl = require('./fixtures/nwsl-final.json');            // CHI 0, SD 2

test.beforeEach(async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  await page.waitForFunction(() => typeof soccerFromEspn === 'function');
});

// A game page's game object around a recorded summary, as the app builds it
const asGame = `(s, league) => {
  const comp = s.header.competitions[0], side = h => comp.competitors.find(c => c.homeAway === h), away = side('away'), home = side('home');
  return { league, state:comp.status.type.state, st:comp.status.type, s, comp, away, home, byId:id => [away, home].find(c => String(c.team.id) === String(id)) };
}`;

test('ESPN adapter: goals, own goals, scorers and assists from a recorded match', async ({ page }) => {
  const r = await page.evaluate(s => {
    const m = soccerFromEspn(s), abbr = id => s.header.competitions[0].competitors.find(c => String(c.team.id) === id)?.team.abbreviation;
    return { n:m.plays.length, keys:m.plays.filter(p => p.key).length,
      goals:m.plays.filter(p => p.scoring).map(p => `${p.clock} ${abbr(p.teamId)} ${p.scorer}${p.assist ? ' (' + p.assist + ')' : ''}${p.ownGoal ? ' OG' : ''}`),
      ordered:m.plays.every((p, i) => !i || p.wallclockMs == null || m.plays[i - 1].wallclockMs == null || p.wallclockMs >= m.plays[i - 1].wallclockMs),
      ids:new Set(m.plays.map(p => p.id)).size === m.plays.length,
      firstLast:[m.plays[0].label, m.plays.at(-1).label], noRaw:m.plays.every(p => !('type' in p) && !('participants' in p)) };
  }, ownGoals);
  // an own goal counts for the team it helps: Porteous (LAFC) for SJ, Roberts (SJ) for LAFC
  expect(r.goals).toEqual(["53' SJ Ousseni Bouda (Timo Werner)", "56' SJ Timo Werner (Beau Leroux)", "58' SJ Ryan Porteous OG", "74' LAFC Reid Roberts OG", "80' SJ Ousseni Bouda (Niko Tsakiris)"]);
  expect(r.ordered).toBe(true);
  expect(r.ids).toBe(true);
  expect(r.firstLast[0]).toMatch(/kickoff/i);
  expect(r.noRaw).toBe(true);
  expect(r.keys).toBeLessThan(r.n);
});

test('the play-by-play, scoring summary, latest plays and insights draw from the model', async ({ page }) => {
  const r = await page.evaluate(([fx, mk]) => {
    const out = {};
    for (const [name, s, league] of fx) {
      const g = eval(mk)(s, league), text = html => { const el = document.createElement('div'); el.innerHTML = html; return el; };
      view.s = s; view.fresh = new Set(); view.period = 'all'; view.soccerShow = 'key';
      const key = text(renderPlays(g));
      view.soccerShow = 'all';
      const all = text(renderPlays(g));
      view.soccerShow = 'key';
      const live = { ...g, state:'in' };
      out[name] = { key:key.querySelectorAll('li').length, all:all.querySelectorAll('li').length, chips:[...key.querySelectorAll('[data-soccer-show]')].map(b => b.textContent),
        lights:key.querySelectorAll('.goal-mine').length, scoring:[...text(scoringSummary(g)).querySelectorAll('li .clk')].map(x => x.textContent),
        recent:text(recentPlays(g)).querySelectorAll('li').length,
        insights:[...text(soccerInsights(live)).querySelectorAll('li')].map(li => li.textContent).filter(t => /twice|hat trick/.test(t)) };
    }
    view.s = null;
    return out;
  }, [[['own', ownGoals, 'usa.1'], ['pen', penalty, 'usa.1'], ['nwsl', nwsl, 'usa.nwsl']], asGame]);
  expect(r.own.scoring).toEqual(["53'", "56'", "58'", "74'", "80'"]);
  expect(r.own.lights).toBe(4); // the Earthquakes' goals on the Bay Area view, the own goal for them included
  expect(r.own.insights).toEqual(['Ousseni Bouda has scored twice.']); // own goals aren't anyone's brace
  expect(r.pen.scoring).toEqual(["9'", "58'", "78'", "83'", "85'", "88'"]); // the penalty counts
  expect(r.pen.insights).toEqual(['Preston Judd has scored twice.']);
  for (const k of ['own', 'pen', 'nwsl']) {
    expect(r[k].chips).toEqual(['Key events', 'All']);
    expect(r[k].all).toBeGreaterThan(r[k].key);
    expect(r[k].recent).toBe(8);
  }
  expect(r.nwsl.lights).toBe(0);
  expect(r.nwsl.scoring.length).toBe(2);
});

// Soccer features read the model, never ESPN's feeds: keep it that way
test('soccer feature code reads the soccer model, not ESPN\'s feeds', () => {
  const fs = require('fs'), path = require('path');
  const strip = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const files = fs.readdirSync(path.join(__dirname, '..', 'js')).filter(f => f.endsWith('.js'));
  const found = [];
  // ESPN's soccer feeds are read in one place: the adapter
  for (const f of files) {
    let src = strip(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8'));
    // and the memo key, which checks whether they changed
    if (f === 'soccer.js') for (const name of ['soccerFromEspn', 'soccerGame']) { const i = src.indexOf(`function ${name}(`), j = src.indexOf('\n}\n', i); src = src.slice(0, i) + src.slice(j); }
    for (const re of [/\.keyEvents\b/, /\.commentary\b/]) if (re.test(src)) found.push(`${f}: ${re}`);
  }
  // and the soccer features don't fall back on ESPN-shaped plays
  const body = (f, name) => { const src = strip(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8')), i = src.search(new RegExp(`^function ${name}\\(`, 'm'));
    return i < 0 ? null : src.slice(i, src.indexOf('\n}\n', i)); };
  const espn = [/\bg\.s\.plays\b/, /\.scoringPlay\b/, /\.type\?\.text/, /\bp\.team\?\.id\b/, /\bclock\?\.displayValue\b/];
  for (const [f, name] of [['soccer.js', 'soccerPlayRow'], ['soccer.js', 'soccerBreak'], ['insights.js', 'soccerInsights'], ['game-tabs.js', 'soccerScoringSummary']]) {
    const b = body(f, name);
    if (b == null) found.push(`${name} missing`); else found.push(...espn.filter(re => re.test(b)).map(re => `${name}: ${re}`));
  }
  const tabs = strip(fs.readFileSync(path.join(__dirname, '..', 'js', 'game-tabs.js'), 'utf8')), i = tabs.indexOf('  if (isSoccer(g.league)) {\n    const all');
  if (i < 0) found.push('play-by-play soccer branch missing');
  else found.push(...espn.filter(re => re.test(tabs.slice(i, tabs.indexOf('\n  }', i)))).map(re => `play-by-play: ${re}`));
  expect(found).toEqual([]);
});
