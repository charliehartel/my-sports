// The baseball game model, built from a recorded MLB game (tests/fixtures/mlb-extra-innings.json, from
// scripts/record-fixture.mjs): Dodgers at Giants, 5–1 in ten innings, 608 plays with every pitch.
const { test, expect } = require('./helpers');
const extras = require('./fixtures/mlb-extra-innings.json');

test.beforeEach(async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  await page.waitForFunction(() => typeof baseballFromEspn === 'function');
});

// A game page's game object around a recorded summary, cut to its first n plays (live) or whole (final)
const asGame = `(s0, n) => {
  const s = JSON.parse(JSON.stringify(s0)), comp = s.header.competitions[0];
  if (n != null) { s.plays = s.plays.slice(0, n); comp.status = { ...comp.status, period:s.plays.at(-1).period.number, type:{ ...comp.status.type, state:'in', completed:false, name:'STATUS_IN_PROGRESS', shortDetail:'Top 5th' } }; }
  const side = h => comp.competitors.find(c => c.homeAway === h), away = side('away'), home = side('home');
  return { league:'mlb', state:comp.status.type.state, st:comp.status.type, s, comp, away, home, byId:id => [away, home].find(c => String(c.team.id) === String(id)) };
}`;

test('ESPN adapter: kinds, half-innings, pitches and at-bats from a recorded game', async ({ page }) => {
  const r = await page.evaluate(s => {
    const m = baseballFromEspn(s), kinds = {};
    for (const p of m.plays) kinds[p.kind] = (kinds[p.kind] || 0) + 1;
    const pitches = m.plays.filter(p => p.kind === 'pitch'), results = m.plays.filter(p => p.kind === 'result');
    const first = pitches[0];
    return { n:m.plays.length, kinds, first:{ ...first.pitch, atBatId:first.atBatId, inning:first.inning, half:first.half },
      innings:Math.max(...m.plays.map(p => p.inning)), halves:[...new Set(m.plays.map(p => p.half))].sort(),
      // every at-bat's pitches end where its result is
      atBats:results.filter(r => pitches.some(p => p.atBatId === r.atBatId)).length, results:results.length,
      runs:baseballScoringPlays(m).map(p => `${baseballHalf(p)} ${p.score.away}–${p.score.home}`),
      noRaw:m.plays.every(p => !('summaryType' in p) && !('period' in p)) };
  }, extras);
  expect(r.n).toBe(608);
  expect(r.kinds).toEqual({ marker:199, pitch:297, result:108, event:4 });
  expect(r.first).toEqual({ result:'Ground Out', resultType:'ground-out', pitchType:'Sinker', mph:95, x:120, y:184, balls:0, strikes:0, atBatId:'4018171160001', inning:1, half:'top' });
  expect(r.innings).toBe(10);
  expect(r.halves).toEqual(['bottom', 'end', 'mid', 'top']); // 'mid' and 'end': the half-innings' end markers
  expect(r.atBats).toBeGreaterThan(r.results * .7);
  expect(r.runs).toEqual(['Bot 2nd 0–1', 'Top 4th 1–1', 'Top 10th 2–1', 'Top 10th 5–1']);
  expect(r.noRaw).toBe(true);
});

test('the play-by-play, scoring summary, latest plays, diamond and break clock draw from the model', async ({ page }) => {
  const r = await page.evaluate(([s, mk]) => {
    const text = html => { const el = document.createElement('div'); el.innerHTML = html; return el; };
    const final = eval(mk)(s), live = eval(mk)(s, 301);
    view.fresh = new Set(); view.period = 'all'; view.open = new Set(); view.sit = null;
    const pbp = text(renderPlays(final)), livePbp = text(renderPlays(live));
    const out = {
      halves:[...pbp.querySelectorAll('.half')].map(h => h.textContent), liveFirstHalf:livePbp.querySelector('.half').textContent,
      atBats:pbp.querySelectorAll('details.ab').length, pitchRows:pbp.querySelectorAll('.pitchlist li').length,
      scoring:[...text(scoringSummary(final)).querySelectorAll('li')].map(li => `${li.querySelector('.clk').textContent} ${li.querySelector('.scr').textContent}`),
      recent:[...text(recentPlays(live)).querySelectorAll('li .clk')].map(c => c.textContent),
    };
    view.sit = { balls:3, strikes:2, outs:2, onSecond:{}, batter:{ athlete:{ displayName:'Matt Chapman' } }, pitcher:{ athlete:{ displayName:'Blake Snell' } } };
    const d = text(mlbDiamond(live));
    out.diamond = { count:[...d.querySelectorAll('.count .dots')].map(x => x.querySelectorAll('.on').length), bases:[...d.querySelectorAll('svg[aria-label="Runners on base"] rect')].map(x => x.getAttribute('fill') !== 'none'),
      matchup:d.textContent.includes('Matt Chapman vs. Blake Snell'), lastPlay:d.querySelector('.lastplay')?.textContent, pitches:d.querySelectorAll('.pitchlist li').length };
    view.sit = null;
    const mid = eval(mk)(s, 200);
    mid.st.shortDetail = 'Mid 5th'; view.s = mid.s; view.breakSeen = {};
    out.brk = breakInfo(mid)?.kind;
    mid.st.shortDetail = 'Top 6th';
    out.noBrk = breakInfo(mid);
    view.s = null;
    return out;
  }, [extras, asGame]);
  expect(r.halves.length).toBe(20);
  expect(r.halves.slice(0, 2)).toEqual(['Top 1st', 'Bottom 1st']);
  expect(r.halves.at(-1)).toBe('Bottom 10th');
  expect(r.liveFirstHalf).toMatch(/^(Top|Bottom) \d/); // live: the latest half-inning first
  expect(r.atBats).toBeGreaterThan(50);
  expect(r.pitchRows).toBeGreaterThan(200);
  expect(r.scoring).toEqual(['Bot 2nd 0–1', 'Top 4th 1–1', 'Top 10th 2–1', 'Top 10th 5–1']);
  expect(r.recent.length).toBe(8);
  expect(r.recent.every(c => /^[TB]\d+$/.test(c))).toBe(true);
  expect(r.diamond.count).toEqual([3, 2, 2]);
  expect(r.diamond.bases).toEqual([true, false, false]); // second base is drawn first
  expect(r.diamond.matchup).toBe(true);
  expect(r.diamond.lastPlay).toMatch(/^Last play/);
  expect(r.brk).toBe('Between innings');
  expect(r.noBrk).toBeNull();
});

// MLB features read the model, never ESPN's plays: keep it that way
test('baseball feature code reads the baseball model, not ESPN\'s plays', () => {
  const fs = require('fs'), path = require('path');
  const strip = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const read = f => strip(fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8'));
  const body = (f, name) => { const src = read(f), i = src.search(new RegExp(`^function ${name}\\(`, 'm'));
    return i < 0 ? null : src.slice(i, src.indexOf('\n}\n', i)); };
  const espn = [/\bg\.s\.plays\b/, /\.summaryType\b/, /\.scoringPlay\b/, /\.type\?\.type\b/, /\.period\?\.(type|number)\b/, /\.pitchCoordinate\b/, /\.resultCount\b/, /\.awayScore\b/];
  const found = [];
  for (const [f, name] of [['baseball.js', 'baseballPlayRow'], ['baseball.js', 'baseballSituation'], ['baseball.js', 'baseballBreak'],
    ['baseball.js', 'baseballPlaysTab'], ['baseball.js', 'baseballScoringSummary'], ['insights.js', 'mlbDiamond'], ['gamecast.js', 'lastPlays'], ['gamecast.js', 'recentPlays']]) {
    const b = body(f, name);
    if (b == null) found.push(`${name} missing`); else found.push(...espn.filter(re => re.test(b)).map(re => `${name}: ${re}`));
  }
  // ESPN's play fields are read in one place in baseball.js: the adapter
  const src = read('baseball.js'), i = src.indexOf('function baseballPlay('), j = src.indexOf('\n}\n', i);
  found.push(...espn.filter(re => re.test(src.slice(0, i) + src.slice(j))).map(re => `baseball.js: ${re}`));
  // and MLB's break clock no longer goes through the generic one
  if (/'mlb'.*Between innings/.test(body('game.js', 'breakInfo') || '')) found.push('breakInfo: MLB still in the generic path');
  expect(found).toEqual([]);
});
