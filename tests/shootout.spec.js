// The shootout tracker, from a recorded game (tests/fixtures/nhl-shootout.json): Utah shoots first, the Sharks win it
// 2–1 in the fifth round (Trocheck; Celebrini; Marchment).
const { test, expect } = require('./helpers');
const fx = require('./fixtures/nhl-shootout.json');

test.beforeEach(async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/?view=bayarea#/changelog');
  await page.waitForFunction(() => typeof hockeyShootoutBox === 'function');
});

// The box after the first n shootout attempts (null: the whole game)
const at = (page, n) => page.evaluate(([s0, n]) => {
  const s = JSON.parse(JSON.stringify(s0)), comp = s.header.competitions[0];
  if (n != null) {
    const start = s.plays.findIndex(p => Number(p.period?.number) >= 5), shots = [];
    s.plays.forEach((p, i) => { if (i > start && Number(p.period?.number) >= 5 && /Goal|Shot|Missed/.test(p.type?.text)) shots.push(i); });
    s.plays = s.plays.slice(0, n ? shots[n - 1] + 1 : start + 1);
    comp.status = { ...comp.status, period:5, type:{ ...comp.status.type, state:'in', completed:false, name:'STATUS_IN_PROGRESS', shortDetail:'In SO' } };
  }
  const side = h => comp.competitors.find(c => c.homeAway === h), away = side('away'), home = side('home');
  const g = { league:'nhl', state:comp.status.type.state, st:comp.status.type, s, comp, away, home, byId:id => [away, home].find(c => String(c.team.id) === String(id)) };
  const el = document.createElement('div'); el.innerHTML = hockeyShootoutBox(g);
  const grid = [...el.querySelectorAll('.so-grid tbody tr')].map(tr => [...tr.children].map(c => c.matches('th') ? c.textContent.trim() : c.classList.contains('so-t') ? c.textContent
    : (c.querySelector('.so-goal') ? 'G' : c.querySelector('.so-miss') ? 'x' : c.classList.contains('so-up') ? '?' : '.')).join(' '));
  return { status:el.querySelector('h3 .sub')?.textContent, grid, now:el.querySelector('thead .so-now')?.textContent || null,
    list:[...el.querySelectorAll('.so-list li')].map(li => li.textContent.replace(/\s+/g, ' ').trim()), html:el.innerHTML };
}, [fx, n]);

test('the shootout box, round by round', async ({ page }) => {
  expect((await at(page, 0)).html).toBe(''); // the shootout has started, nobody has shot
  const r1 = await at(page, 1);
  expect(r1.status).toBe('Round 1 · UTA leads 1–0 · SJ shooting');
  expect(r1.grid).toEqual(['SJ ? . . 0', 'UTA G . . 1']); // away first, like the line score
  expect(r1.now).toBe('1');
  const r3 = await at(page, 4);
  expect(r3.status).toBe('Round 3 · tied 1–1 · UTA shooting');
  expect(r3.grid).toEqual(['SJ x G . 1', 'UTA G x ? 1']);
  const r4 = await at(page, 7);
  expect(r4.status).toBe('Round 4 (sudden death) · tied 1–1 · SJ shooting');
  expect(r4.grid).toEqual(['SJ x G x ? 1', 'UTA G x x x 1']);
  const end = await at(page, null);
  expect(end.status).toBe('SJ wins 2–1 in 5 rounds');
  expect(end.grid).toEqual(['SJ x G x x G 2', 'UTA G x x x x 1']);
  expect(end.now).toBeNull();
  expect(end.list[0]).toBe('R1Vincent Trocheck✓');
  expect(end.list[1]).toBe('R1Adam Gaudette · saved by Karel Vejmelka');
  expect(end.list.at(-1)).toBe('R5Mason Marchment✓');
  expect(end.list[2]).toBe('R2Clayton Keller · missed'); // a miss never reached the goalie
});

test('decided early: a team that can\'t catch up in the first 3 rounds', async ({ page }) => {
  const r = await page.evaluate(() => {
    const shot = (id, team, goal) => ({ id, kind:goal ? 'goal' : 'shot', team, shootout:true, players:[{ name:id, role:goal ? 'scorer' : 'shooter' }] });
    const m = { teams:[{ id:'1' }, { id:'2' }], plays:[shot('a', '1', true), shot('b', '2', false), shot('c', '1', true), shot('d', '2', false)] };
    const so = hockeyShootout(m);
    return { over:so.over, winner:so.winner, next:so.next, round:so.round };
  });
  expect(r).toEqual({ over:true, winner:'1', next:null, round:2 }); // 2–0 after two rounds: one shot left can't make it up
});

test('Gamecast and the Summary tab show it; a game without a shootout doesn\'t', async ({ page }) => {
  const r = await page.evaluate(s0 => {
    const make = s => { const comp = s.header.competitions[0], side = h => comp.competitors.find(c => c.homeAway === h), away = side('away'), home = side('home');
      return { league:'nhl', state:'post', st:comp.status.type, s, comp, away, home, byId:id => [away, home].find(c => String(c.team.id) === String(id)) }; };
    const g = make(JSON.parse(JSON.stringify(s0))), none = make({ ...JSON.parse(JSON.stringify(s0)), plays:s0.plays.filter(p => Number(p.period?.number) < 5) });
    view.s = g.s;
    const out = { summary:renderSummary(g).includes('so-grid'), gamecast:renderGamecast({ ...g, state:'in' }).includes('so-grid'), none:renderSummary(none).includes('so-grid') };
    view.s = null;
    return out;
  }, fx);
  expect(r).toEqual({ summary:true, gamecast:true, none:false });
});
