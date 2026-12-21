const { test, expect } = require('./helpers');

// "Right now" on a team's overview: the few things a fan should know, from what the page already loads
test('team "Right now" picks the three heaviest things to know, one of each kind', async ({ page }) => {
  await page.route(/espn\.com/, r => r.fulfill({ json:{ events:[] } }));
  await page.goto('/#/changelog');
  await page.waitForFunction(() => typeof teamBriefItems === 'function');
  const r = await page.evaluate(() => {
    const now = Date.parse('2026-12-21T18:00:00Z'), day = 864e5;
    const team = (id, short, score, winner) => ({ id, short, name:short, score, winner });
    // 14 finals, oldest first: lost 2, won 3, lost 4, won 5 (the longest run of wins this season)
    const seq = 'LLWWWLLLLWWWWW', finals = [...seq].map((r, i) => ({ id:'f' + i, state:'post', detail:'Final', date:new Date(now - (seq.length - i) * 2 * day),
      home:team('18', 'Sharks', r === 'W' ? 3 : 1, r === 'W'), away:team('9' + i, 'Opp', r === 'W' ? 1 : 3, r !== 'W') }));
    const next = gap => ({ id:'n', state:'pre', detail:'', date:new Date(now + gap * day), home:team('22', 'Kraken', null, false), away:team('18', 'Sharks', null, false) });
    const injury = (name, grp, daysAgo, id = 'p' + name) => ({ id, name, pos:'G', status:grp === 'ir' ? 'Injured Reserve' : 'Day-To-Day', grp, injury:'Hand', back:'2026-12-28', date:new Date(now - daysAgo * day).toISOString() });
    const o = { sched:[...finals, next(1)], injuries:[injury('Old Hurt', 'ir', 30), injury('Yaroslav Askarov', 'ir', 1), injury('Minor Tweak', 'dtd', 1)],
      playerStreaks:{ rows:[{ id:'c', name:'Macklin Celebrini', streaks:[{ hot:true, n:12, text:'12-game point streak' }] }] },
      race:{ positions:[{ key:'wild-card', name:'Western Wild Card', rank:9, target:'3 points back of the wild card cutoff' }] }, moves:{} };
    const news = [{ title:'Askarov out a few weeks', url:'https://example.org/a', published:new Date(now - 2 * 3600e3).toISOString(), sourceName:'San Jose Hockey Now' }];
    const show = list => list.map(x => `${x.lead}${x.text ? ` — ${x.text}` : ''}`);
    const base = show(teamBriefItems(o, 'nhl', '18', news, now));
    // a long break; a streak just snapped; a climb in the standings; a game on now
    const brk = show(teamBriefItems({ ...o, sched:[...finals, next(6)], injuries:[], playerStreaks:null }, 'nhl', '18', [], now));
    const snapped = [...finals, { ...finals[0], id:'x', date:new Date(now - day / 2), home:team('18', 'Sharks', 1, false), away:team('77', 'Ducks', 2, true) }];
    const after = show(teamBriefItems({ sched:snapped, moves:{ 'wild-card':{ from:10, to:8 } }, race:o.race }, 'nhl', '18', [], now));
    const live = show(teamBriefItems({ sched:[...finals, { ...next(0), state:'in', date:new Date(now - 3600e3), detail:'2nd 10:12', home:team('22', 'Kraken', 1, false), away:team('18', 'Sharks', 2, false) }] }, 'nhl', '18', [], now));
    // a live game still comes first after a very long streak
    const long = [...'W'.repeat(20)].map((r, i) => ({ ...finals[0], id:'w' + i, date:new Date(now - (20 - i) * day), home:team('18', 'Sharks', 3, true), away:team('5', 'Opp', 1, false) }));
    const liveLong = show(teamBriefItems({ sched:[...long, { ...next(0), state:'in', date:new Date(now - 3600e3), detail:'1st 5:00', home:team('22', 'Kraken', 0, false), away:team('18', 'Sharks', 0, false) }] }, 'nhl', '18', [], now));
    // a canceled game listed as over, with placeholder scores, doesn't end the run
    const canceled = show(teamBriefItems({ sched:[...finals, { ...finals[0], id:'c', detail:'Canceled', completed:false, date:new Date(now - day / 2), home:team('18', 'Sharks', 0, false), away:team('66', 'Opp', 0, false) }] }, 'nhl', '18', [], now));
    // player streaks: a 2-game streak doesn't count, so a 3-game cold one shows; stale streaks don't show
    const pl = (ps, extra = {}) => show(teamBriefItems({ sched:finals, playerStreaks:ps, ...extra }, 'nhl', '18', [], now)).find(x => /^(Will|Tom)/.test(x)) || null;
    const rows = [{ id:'w', name:'Will Smith', streaks:[{ hot:true, n:2, text:'goals in 2 straight' }] }, { id:'t', name:'Tom Cold', streaks:[{ hot:false, n:4, text:'no points in 4 straight' }] }];
    const through = finals.at(-1).date;
    const players = { eligible:pl({ rows, through }), failed:pl({ rows, through }, { playerStreaksError:true }),
      lastSeason:pl({ rows, through, season:2026 }, { schedCurrent:2027 }), older:pl({ rows, through:new Date(through - 4 * day) }) };
    const staleInjury = show(teamBriefItems({ ...o, injuriesError:true }, 'nhl', '18', [], now)).some(x => /Askarov/.test(x));
    // a final without winner flags goes by the score
    const unflagged = show(teamBriefItems({ sched:[...finals, { ...finals[0], id:'u', date:new Date(now - day / 2), home:team('18', 'Sharks', 3, false), away:team('44', 'Opp', 1, false) }] }, 'nhl', '18', [], now));
    const staleLive = show(teamBriefItems({ sched:[...finals, { ...next(0), state:'in', staleAt:now - 600e3, date:new Date(now - 3600e3), detail:'2nd 10:12', home:team('22', 'Kraken', 1, false), away:team('18', 'Sharks', 2, false) }] }, 'nhl', '18', [], now))[0];
    // standings or a schedule kept after a failed refresh: no standings line, no team streak
    const kept = { standings:show(teamBriefItems({ sched:snapped, moves:{ 'wild-card':{ from:10, to:8 } }, race:o.race, standStale:true }, 'nhl', '18', [], now)),
      schedule:show(teamBriefItems({ ...o, schedDelayed:true }, 'nhl', '18', [], now)) };
    return { base, brk, after, live, liveLong, canceled, players, staleInjury, unflagged, staleLive, asOf:fmtTime(new Date(now - 600e3)), kept };
  });
  expect(r.base).toEqual(['Won 5 straight — their longest run this season', 'Macklin Celebrini — 12-game point streak',
    'Yaroslav Askarov (G) — Injured reserve · Hand · expected back Dec 28 · 1 more new on the injury report']);
  expect(r.brk[0]).toMatch(/^Won 5 straight/);
  expect(r.brk[1]).toMatch(/^\d+ days between games — next @ Kraken, /);
  expect(r.after).toEqual(['Up to 8th in Western Wild Card — from 10th', expect.stringMatching(/^Winning streak over — lost .+ after 5 straight wins$/)]);
  expect(r.live[0]).toMatch(/^Live @ Kraken — 2–1 · 2nd 10:12$/);
  expect(r.liveLong[0]).toMatch(/^Live @ Kraken/);
  expect(r.liveLong[1]).toMatch(/^Won 20 straight/);
  expect(r.canceled[0]).toMatch(/^Won 5 straight/);
  expect(r.staleInjury).toBe(false);
  expect(r.unflagged[0]).toMatch(/^Won 6 straight/);
  expect(r.kept.standings.some(x => /Wild Card/.test(x))).toBe(false);
  expect(r.kept.schedule.some(x => /straight/.test(x) && !/Celebrini/.test(x))).toBe(false);
  expect(r.staleLive).toBe(`Live @ Kraken — 2–1 · 2nd 10:12 · as of ${r.asOf}`);
  expect(r.players).toEqual({ eligible:'Tom Cold — no points in 4 straight', failed:null, lastSeason:null, older:null });
});
