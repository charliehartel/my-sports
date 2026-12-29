// Deterministic checks of the app's own calculations (no live data needed beyond loading the page).
const { test, expect } = require('./helpers');

test.beforeEach(async ({ page }) => {
  await page.route(/site\.api\.espn\.com/, r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"events":[]}' }));
  await page.goto('/#/');
  await page.waitForFunction(() => typeof bayArea === 'function');
});

test('Bay Area TV rules', async ({ page }) => {
  const r = await page.evaluate(() => {
    const cle = { abbr: 'CLE', short: 'Cavaliers' };
    const sunday1pmET = new Date('2026-12-06T18:00:00Z');
    const sundayNightET = new Date('2026-11-30T01:20:00Z');
    return {
      nbc: bayArea('nfl', sundayNightET, [{ name: 'NBC', market: 'national' }], cle, { abbr: 'LV' })?.label,
      regional: bayArea('nfl', sunday1pmET, [{ name: 'CBS', market: 'national' }], cle, { abbr: 'CIN' })?.label,
      niners: bayArea('nfl', sunday1pmET, [{ name: 'Fox', market: 'national' }], cle, { abbr: 'SF', short: '49ers' })?.label,
      rsn: bayArea('nba', new Date(), [{ name: 'DAZN CLE', market: 'home' }], cle, { abbr: 'MIA' }),
      warriors: bayArea('nba', new Date(), [{ name: 'DAZN CLE', market: 'away' }], { abbr: 'GS', short: 'Warriors' }, cle)?.label,
      prime: bayArea('nba', new Date(), [{ name: 'Prime Video', market: 'national' }], cle, { abbr: 'BOS' })?.label,
      pkgOnly: bayArea('mlb', new Date(), [{ name: 'MLB.TV', market: 'national' }], cle, { abbr: 'KC' }),
      nothing: bayArea('nba', new Date(), [], cle, { abbr: 'BOS' }),
    };
  });
  expect(r.nbc).toBe('KNTV 11 · NBC');
  expect(r.regional).toBe('Maybe · CBS regional');
  expect(r.niners).toBe('KTVU 2 · FOX');
  expect(r.rsn).toMatchObject({ lvl: 0, label: 'Not on Bay Area TV', sub: 'NBA League Pass' });
  expect(r.warriors).toBe('NBC Sports Bay Area');
  expect(r.prime).toBe('Prime Video');
  expect(r.pkgOnly).toBeNull();
  expect(r.nothing).toBeNull();
});

test('a regional Browns game is "not on Bay Area TV" when the 49ers have the same network and slot', async ({ page }) => {
  const label = await page.evaluate(async () => {
    sfCache['20261206'] = Promise.resolve({ events: [{ id: 'sf', date: '2026-12-06T18:00Z', competitions: [{ competitors: [{ team: { abbreviation: 'SF' } }], broadcasts: [{ market: 'national', names: ['CBS'] }] }] }] });
    const g = { id: 'cle', league: 'nfl', date: new Date('2026-12-06T18:00Z') };
    g.bay = bayArea('nfl', g.date, [{ name: 'CBS', market: 'national' }], { abbr: 'CLE' }, { abbr: 'CIN' });
    await refineBay([g]);
    return `${g.bay.label} / ${g.bay.sub}`;
  });
  expect(label).toBe('Not on Bay Area TV / KPIX 5 has the 49ers');
});

test('season leaders align ranks with stat labels and values at the right edge', async ({ page }) => {
  for (const width of [1000, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const layouts = await page.evaluate(() => {
      const away = { team: { id: '101', abbreviation: 'A', displayName: 'Away Team' } };
      const home = { team: { id: '102', abbreviation: 'H', displayName: 'Home Team' } };
      const categories = stats => stats.map(([name, displayValue], i) => ({
        name, displayName: name,
        leaders: [{ athlete: { id: String(i + 1), displayName: 'A Long Player Surname' }, displayValue }],
      }));
      const preview = (league, stats) => pxLeaders({ league, away, home, px, s: {
        leaders: [away, home].map(c => ({ team: c.team, leaders: categories(stats) })),
      } });
      const skater = (id, goals, assists) => ({
        id, name: 'A Long Player Surname',
        vals: Object.fromEntries(Object.entries({ goals, assists, points: goals + assists }).map(([k, value]) => [k, { value }])),
      });
      const px = { done: true, ranks: { 1: { avgPoints: '8th', passingYards: 'Tied-15th' }, 2: { avgAssists: 'Tied-103rd' } } };
      const players = { team: [skater('1', 12, 4), skater('2', 7, 18)] };
      const nx = { players: { 101: players, 102: players }, roster: {}, ranks: { 1: { goals: '8th' }, 2: { assists: 'Tied-103rd' } } };
      const host = document.createElement('div');
      host.className = 'wrap';
      document.body.append(host);
      const measure = html => {
        host.innerHTML = html;
        return [...host.querySelectorAll('.two > div')].map(col => {
          const rows = [...col.querySelectorAll('li')];
          const edges = rows.map(row => row.querySelector('.num').getBoundingClientRect().right);
          const ranks = [...col.querySelectorAll('.lrk')].filter(rank => rank.textContent);
          return {
            ranks: ranks.length,
            rankAboveValue: ranks.every(rank => {
              const row = rank.closest('li'), rankRect = rank.getBoundingClientRect();
              const label = row.querySelector('.small').getBoundingClientRect();
              const value = row.querySelector('.num').getBoundingClientRect();
              return Math.abs(rankRect.bottom - label.bottom) < 1 &&
                rankRect.bottom <= value.top + 1 && Math.abs(rankRect.right - value.right) < 1;
            }),
            aligned: edges.length > 1 && edges.every(edge => Math.abs(edge - col.getBoundingClientRect().right) < 1),
            fits: col.scrollWidth <= col.clientWidth + 1,
          };
        });
      };
      const result = {
        nba: measure(preview('nba', [['pointsPerGame', '22'], ['assistsPerGame', '7'], ['reboundsPerGame', '10.2']])),
        nfl: measure(preview('nfl', [['passingYards', '250/368, 3,029 YDS, 21 TD, 5 INT'], ['sacks', '7.5']])),
        nhl: measure(nhlLeaders({ league: 'nhl', state: 'pre', away, home, nx, s: {} })),
      };
      host.remove();
      return result;
    });
    const aligned = ranks => Array(2).fill({ ranks, rankAboveValue: true, aligned: true, fits: true });
    expect(layouts).toEqual({ nba: aligned(2), nfl: aligned(1), nhl: aligned(2) });
  }
});

test('NBA rating formulas', async ({ page }) => {
  const m = await page.evaluate(() => nbaMetrics({ gp: 19, pts: 2230, pa: 2223, fga: 1692, fgm: 797, fta: 461, tpm: 278, tpa: 770, oreb: 214, tov: 256, ast: 506, reb: 858, astTo: 1.98 }));
  expect(m.ortg).toBeCloseTo(115.1, 1);
  expect(m.drtg).toBeCloseTo(114.8, 1);
  expect(m.ts).toBeCloseTo(58.8, 1);
  expect(m.efg).toBeCloseTo(55.3, 1);
});

test('NHL: Bay Area TV, period labels and points sorting', async ({ page }) => {
  const r = await page.evaluate(() => {
    const sj = { abbr: 'SJ', short: 'Sharks' };
    const labels = (type, periods) => periods.map(n => nhlPerLabel(n, { s:{ header:{ season:{ type } } } }));
    const reg = labels(2, [1, 3, 4, 5]), playoffs = labels(3, [4, 5, 6]);
    const row = (id, w, l, otl, rw) => ({ team: { id }, stats: [['wins', w], ['losses', l], ['otLosses', otl], ['points', 2 * w + otl], ['gamesPlayed', w + l + otl], ['regWins', rw]].map(([name, value]) => ({ name, value })) });
    return {
      sharksHome: bayArea('nhl', new Date(), [{ name: 'ESPN+', market: 'national' }, { name: 'NBC Sports BA', market: 'home' }], sj, { abbr: 'VGK' })?.label,
      espnPlusOnly: bayArea('nhl', new Date(), [{ name: 'ESPN+', market: 'national' }, { name: 'NESN', market: 'home' }], { abbr: 'BOS', short: 'Bruins' }, { abbr: 'TOR' }),
      tnt: bayArea('nhl', new Date(), [{ name: 'TNT', market: 'national' }], { abbr: 'BOS' }, { abbr: 'TOR' })?.label,
      reg, playoffs,
      // equal points: fewer games played ranks first, then more regulation wins
      order: standRows([row('a', 10, 8, 2, 9), row('b', 11, 9, 0, 8), row('c', 10, 6, 2, 7), row('d', 10, 6, 2, 9)]).sort(byRecord).map(x => x.id),
    };
  });
  expect(r.sharksHome).toBe('NBC Sports Bay Area');
  expect(r.espnPlusOnly).toMatchObject({ lvl: 0, label: 'Not on Bay Area TV', sub: 'ESPN+' });
  expect(r.tnt).toBe('TNT');
  expect(r.reg).toEqual(['1', '3', 'OT', 'SO']);
  expect(r.playoffs).toEqual(['OT', '2OT', '3OT']);
  expect(r.order).toEqual(['d', 'c', 'a', 'b']);
});

test('NHL penalties: power play, matching penalties and a power-play goal', async ({ page }) => {
  const r = await page.evaluate(() => {
    const pen = (id, team, per, clock, min, kind = 'Minor') => ({ id, team: { id: team }, period: { number: per }, clock: { displayValue: clock }, type: { text: 'Tripping', penaltyMinutes: String(min), penaltyType: kind }, participants: [{ athlete: { displayName: 'P' + id } }], text: 'P' + id + ' Tripping' });
    const goal = (id, team, per, clock) => ({ id, team: { id: team }, period: { number: per }, clock: { displayValue: clock }, type: { text: 'Goal' }, scoringPlay: true });
    const g = (plays, period, left) => ({ league: 'nhl', state: 'in', s: { plays, header: { season: { type: 2 } } }, comp: { status: { period, displayClock: left } },
      away: { team: { id: '18', abbreviation: 'SJ', displayName: 'San Jose Sharks' } }, home: { team: { id: '37', abbreviation: 'VGK', displayName: 'Vegas Golden Knights' } } });
    // VGK minor at 5:00 of the 1st; at 6:00 elapsed (14:00 left) SJ has a 5-on-4 with 1:00 left
    const advantage = g([pen(1, '37', 1, '5:00', 2)], 1, '14:00');
    advantage.s.boxscore = { teams: [{ team: advantage.away.team, statistics: [{ name: 'powerPlayOpportunities', displayValue: '3' }] }] };
    advantage.nx = { teamStats: { 18: { powerPlayPct: { v: '23.5', rank: '11th' } } } };
    const a = nhlPowerPlay(advantage);
    const badge = document.createElement('div');
    badge.className = 'hmid';
    badge.innerHTML = nhlPPBadge(advantage);
    document.body.append(badge);
    const rows = [...badge.querySelector('.ppbar').children];
    const badgeText = rows.map(el => el.textContent);
    const statsText = [...badge.querySelector('.small').children].map(el => el.textContent);
    const stacked = rows.length === 2 && rows[1].getBoundingClientRect().top >= rows[0].getBoundingClientRect().bottom;
    badge.remove();
    // matching minors at the same moment: no power play, both in the box
    const b = g([pen(1, '37', 1, '5:00', 2), pen(2, '18', 1, '5:00', 2)], 1, '14:30');
    const bState = nhlPenaltyState(b);
    // SJ scores on the power play at 5:40: the minor ends, so at 6:00 it's even strength
    const c = nhlPowerPlay(g([pen(1, '37', 1, '5:00', 2), goal(9, '18', 1, '5:40')], 1, '14:00'));
    // a major doesn't end on a goal
    const d = nhlPowerPlay(g([pen(1, '37', 1, '5:00', 5, 'Major'), goal(9, '18', 1, '5:40')], 1, '14:00'));
    return { a: a && { pp: a.pp.abbr, strength: a.strength, left: Math.round(a.left * 60) }, b: nhlPowerPlay(b), inBox: bState.inBox.length, c, d: d && d.pp.abbr, badgeText, statsText, stacked };
  });
  expect(r.a).toEqual({ pp: 'SJ', strength: '5-on-4', left: 60 });
  expect(r.b).toBeNull();
  expect(r.inBox).toBe(2);
  expect(r.c).toBeNull();
  expect(r.d).toBe('SJ');
  expect(r.badgeText).toEqual(['SJ power play', '5-on-4 (1:00)']);
  expect(r.statsText).toEqual(['PP% 23.5 (11th)', '0/3 tonight']);
  expect(r.stacked).toBe(true);
});

test('NHL lines: five-on-five lines, power play and penalty kill units, goals with each unit on the ice', async ({ page }) => {
  const r = await page.evaluate(() => {
    const posRef = n => ({ $ref: `http://x/positions/${n}` });
    const entry = (id, n, name) => ({ playerId: id, displayName: name || id, position: posRef(n) });
    // SJ: forwards a1–a4 (1 = C), defense d1–d2 (4), goalie g1 (5); COL: skaters c1–c5 and goalie g2
    const sj = [...['a1', 'a2', 'a3', 'a4', 'a3x'].map(i => entry(i, 1)), entry('d1', 4), entry('d2', 4), entry('g1', 5)];
    const col = [...['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map(i => entry(i, 1)), entry('g2', 5)];
    const even = { 18: ['a1', 'a2', 'a3', 'd1', 'd2', 'g1'], 17: ['c1', 'c2', 'c3', 'c4', 'c5', 'g2'] };
    const pp = { 18: ['a1', 'a2', 'a3', 'a4', 'd1', 'g1'], 17: ['c1', 'c2', 'c3', 'c4', 'g2'] };
    const pk = { 18: ['a1', 'a2', 'd1', 'd2', 'g1'], 17: ['c1', 'c2', 'c3', 'c4', 'c5', 'g2'] };
    const extraAttacker = { 18: even[18], 17: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'] };
    const pulledFaceoff = { 18: pp[18].filter(i => i !== 'g1'), 17: pp[17] };
    const g = { nx: { playersDone: true, players: {}, roster: { 18: sj, 17: col },
      lines: { seen: {}, samples: [even, even, even, pp, pp, pk, pk, pulledFaceoff, pulledFaceoff],
        goals: { g1: { team: '18', strength: 'even-strength', on: even }, g2: { team: '17', strength: 'power-play', on: pk },
          // mid-change: two of L1 (a1, a2), a4, and one of the pair (d1) with a spare forward
          g3: { team: '18', on: { 18: ['a1', 'a2', 'a4', 'd1', 'a3x', 'g1'], 17: even[17] } },
          g4: { team: '18', strength: 'empty-net', on: extraAttacker },
          g5: { team: '18', strength: 'even-strength', on: { 18: even[18].slice(0, 4).concat('g1'), 17: pk[17].slice(1) } },
          g6: { team: '18', on: { 18: pp[18] } },
          g7: { team: '18', strength: 'short-handed', on: pk },
          g8: { team: '18', strength: 'power-play', on: pp } } } } };
    const l = nhlLines(g, '18');
    const lz = nhlLines(g, '18', () => '17'); // every faceoff in COL's end: SJ's offensive zone
    const out = { fwd: l.fwd.map(x => x.ids.join(',')), def: l.def.map(x => x.ids.join(',')), pp: l.pp.map(x => x.ids.join(',')), pk: l.pk.map(x => x.ids.join(',')), n: l.n, ppSamples: l.pp[0].c,
      credit: (() => { const c = nhlGoalCredit(g, '18', l); return { line1: c.get(l.fwd[0]), pair1: c.get(l.def[0]), pk1: c.get(l.pk[0]), pp1: c.get(l.pp[0]) || null }; })() };
    out.zones = [lz.fwd[0].zones, lz.def[0].zones, lz.pp[0]?.zones ?? null];
    return out;
  });
  expect(r.zones).toEqual([{ oz: 3, dz: 0, nz: 0 }, { oz: 3, dz: 0, nz: 0 }, null]); // five-on-five faceoffs only
  expect(r.fwd).toEqual(['a1,a2,a3']);
  expect(r.def).toEqual(['d1,d2']);
  expect(r.pp).toEqual(['a1,a2,a3,a4,d1']);
  expect(r.pk).toEqual(['a1,a2,d1,d2']);
  expect(r.n).toBe(3); // the special-teams faceoffs aren't counted as lines
  expect(r.ppSamples).toBe(2); // a pulled-goalie faceoff is not one of the power-play unit's samples
  expect(r.credit.line1).toEqual({ gf: 2, ga: 0 }); // the even-strength goal, and the mid-change one with two of its three
  expect(r.credit.pair1).toEqual({ gf: 1, ga: 0 }); // the mid-change goal had only one of the pair: not theirs
  expect(r.credit.pk1).toEqual({ gf: 1, ga: 1 }); // the shorthanded goal and the opponent's power-play goal
  expect(r.credit.pp1).toEqual({ gf: 1, ga: 0 });
});

test('NHL lines reload: live every 30 seconds, and once after the final for a late goal', async ({ page }) => {
  const r = await page.evaluate(() => {
    const now = 1e6, x = (o = {}) => ({ linesBusy: false, linesAt: now - 10e3, lines: { samples: [], goals: { a: {}, b: {} } }, ...o });
    return {
      pre: nhlLinesDue(x({ linesAt: 0 }), 'pre', 0, now),
      first: nhlLinesDue(x({ linesAt: 0 }), 'in', 0, now),
      tooSoon: nhlLinesDue(x(), 'in', 2, now),
      thirtySec: nhlLinesDue(x({ linesAt: now - 31e3 }), 'in', 2, now),
      finalAllIn: nhlLinesDue(x(), 'post', 2, now),
      finalLateGoal: nhlLinesDue(x(), 'post', 3, now),
      busy: nhlLinesDue(x({ linesBusy: true }), 'post', 3, now),
    };
  });
  expect(r).toEqual({ pre: false, first: true, tooSoon: false, thirtySec: true, finalAllIn: false, finalLateGoal: true, busy: false });
});

test('NHL out tonight: grouped as injured reserve, out and scratched, with positions in the box score footer', async ({ page }) => {
  const r = await page.evaluate(() => {
    const away = { team: { id: '18', abbreviation: 'SJ', displayName: 'San Jose Sharks' } }, home = { team: { id: '17', abbreviation: 'COL', displayName: 'Colorado Avalanche' } };
    const inj = (id, name, short, pos, status) => ({ athlete: { id, displayName: name, shortName: short, position: { abbreviation: pos } }, status, details: { type: 'Upper Body' } });
    const s = { injuries: [{ team: { id: '18' }, injuries: [inj('1', 'Jacob Trouba', 'J. Trouba', 'D', 'Out'), inj('2', 'Kiefer Sherwood', 'K. Sherwood', 'LW', 'Injured Reserve'), inj('3', 'Will Smith', 'W. Smith', 'C', 'Day-To-Day')] }] };
    const nx = { players: {}, roster: { 18: [{ playerId: '1', displayName: 'Trouba', scratched: true, position: { $ref: 'x/positions/4' } },
      { playerId: '9', displayName: 'Lund', scratched: true, position: { $ref: 'x/positions/1' } }], 17: [] } };
    const g = { league: 'nhl', away, home, s, nx };
    const el = document.createElement('div');
    el.innerHTML = nhlOutTonight(g);
    const col = el.querySelector('.two > div');
    const groups = [...col.querySelectorAll('.outgrp')].map(x => x.textContent);
    const names = [...col.querySelectorAll('.pvl')].map(u => [...u.querySelectorAll('.nm')].map(x => x.textContent));
    const tags = [...col.querySelectorAll('.tagx')].map(x => x.textContent);
    const foot = document.createElement('div');
    foot.innerHTML = nhlScratchNote(g);
    return { groups, names, tags, foot: foot.textContent };
  });
  expect(r.groups).toEqual(['Injured reserve', 'Out', 'Scratched']);
  expect(r.names).toEqual([['Kiefer Sherwood'], ['Jacob Trouba', 'Will Smith'], ['Lund']]);
  expect(r.tags).toEqual(['Day-To-Day']); // only the status the group doesn't already say
  expect(r.foot).toBe('SJ IR Sherwood LW · Out Trouba D, Smith C · Scratched Lund C');
});

test('NHL gamecast: last play marks the stat it changed; penalty box lists only who is in it', async ({ page }) => {
  const r = await page.evaluate(() => {
    const st = (sog, fo, blocks) => [
      { name: 'shotsTotal', displayValue: String(sog) }, { name: 'faceoffsWon', displayValue: String(fo) },
      { name: 'blockedShots', displayValue: String(blocks) },
    ];
    const away = { homeAway: 'away', team: { id: '18', abbreviation: 'SJ', displayName: 'San Jose Sharks', logo: 'https://a.espncdn.com/sj.png' } };
    const home = { homeAway: 'home', team: { id: '17', abbreviation: 'COL', displayName: 'Colorado Avalanche', logo: 'https://a.espncdn.com/col.png' } };
    const pen = { id: 1, team: { id: '17' }, period: { number: 1 }, clock: { displayValue: '5:00' }, type: { text: 'Interference', penaltyMinutes: '2', penaltyType: 'Minor' }, participants: [{ athlete: { displayName: 'Sam Malinski' } }], text: 'Sam Malinski Interference' };
    const g = plays => ({ league: 'nhl', state: 'in', away, home, byId: id => [away, home].find(c => c.team.id === String(id)),
      comp: { status: { period: 1, displayClock: '14:00' } },
      s: { plays, header: { season: { type: 2 } }, boxscore: { teams: [{ team: away.team, statistics: st(3, 4, 2) }, { team: home.team, statistics: st(1, 5, 0) }] } } });
    const html = (fn, x) => { const el = document.createElement('div'); el.innerHTML = fn(x); return el; };
    const faceoff = html(nhlLive, g([{ type: { text: 'Face Off' }, team: { id: '18' }, period: { number: 1 }, clock: { displayValue: '6:06' }, text: 'Macklin Celebrini faceoff won against Brock Nelson' }]));
    const shot = html(nhlLive, g([{ type: { text: 'Shot' }, team: { id: '17' }, period: { number: 1 }, clock: { displayValue: '5:26' }, text: 'Nazem Kadri Wrist Shot saved by Alex Nedeljkovic' }]));
    const block = html(nhlLive, g([{ type: { text: 'Blocked' }, team: { id: '18' }, period: { number: 2 }, clock: { displayValue: '10:45' }, text: 'Cale Makar shot blocked by Nolan Allan' }]));
    const faceoffCount = faceoff.querySelector('.stathit');
    document.body.append(faceoff);
    const faceoffStyle = getComputedStyle(faceoffCount);
    const underlineOnly = faceoffStyle.textDecorationLine === 'underline' && faceoffStyle.color === getComputedStyle(faceoffCount.parentElement).color;
    faceoff.remove();
    const box = html(nhlPenaltyBox, g([pen]));
    return {
      foLine: faceoff.querySelector('.small').textContent, foHit: faceoff.querySelector('.stathit')?.closest('b').textContent,
      layout: !!faceoff.querySelector('.lpline .logo + div'),
      shotLine: shot.querySelector('.small').textContent, shotHit: shot.querySelector('.stathit')?.closest('b').textContent,
      blockLine: block.querySelector('.small').textContent, blockHit: [...block.querySelectorAll('.stathit')].map(el => el.closest('b').textContent),
      underlineOnly,
      boxHead: box.querySelector('h3').textContent, boxRows: [...box.querySelectorAll('.penbox li .nm')].map(x => x.textContent),
      teamHeads: box.querySelectorAll('.teamhead').length, special: box.querySelector('.meta')?.textContent || '',
    };
  });
  expect(r.foLine).toBe('FO won SJ 4 · COL 5'); // shots on goal only under a shot or goal; the header counts them
  expect(r.foHit).toBe('SJ 4');
  expect(r.layout).toBe(true);
  expect(r.shotLine).toBe('SOG SJ 3 · COL 1');
  expect(r.shotHit).toBe('COL 1');
  expect(r.blockLine).toBe('Blocks SJ 2 · COL 0');
  expect(r.blockHit).toEqual(['SJ 2']);
  expect(r.underlineOnly).toBe(true);
  expect(r.boxHead).toContain('SJ PP · 5-on-4');
  expect(r.boxRows).toEqual(['Sam Malinski']);
  expect(r.teamHeads).toBe(0);
  expect(r.special).toContain('Tonight 0/0');
});

test('NHL Last Play underlines PIM for every team penalized at the stoppage', async ({ page }) => {
  const result = await page.evaluate(() => {
    const side = (id, abbreviation) => ({ team:{ id, abbreviation } });
    const away = side('18', 'SJ'), home = side('12', 'NYI');
    const play = (text, team, minutes, period = 1, clock = '17:44') => ({ team:{ id:team }, period:{ number:period },
      clock:{ displayValue:clock }, type:{ text, penaltyMinutes:minutes }, text });
    const islanders = { ...play('Fighting', '12', '5'), text:'Tony DeAngelo Fighting against Mason Marchment' };
    const sharks = { ...play('Fighting', '18', '5'), text:'Mason Marchment Fighting against Tony DeAngelo' };
    const statistics = minutes => [{ name:'penaltyMinutes', displayValue:minutes }];
    const check = plays => {
      const g = { league:'nhl', away, home, byId:id => [away, home].find(c => c.team.id === String(id)), s:{ plays, boxscore:{ teams:[
        { team:away.team, statistics:statistics('11') }, { team:home.team, statistics:statistics('7') },
      ] } } };
      const card = document.createElement('div');
      card.innerHTML = nhlLive(g);
      return { line:card.querySelector('.small').textContent, underlined:[...card.querySelectorAll('.stathit')].map(el => el.closest('b').textContent) };
    };
    return {
      fight:check([islanders, sharks]),
      unequal:check([play('Roughing', '12', '2'), play('Stoppage'), sharks]),
      separate:check([play('Tripping', '12', '2', 1, '17:00'), sharks]),
      restart:check([islanders, play('Face Off', '12'), sharks]),
      differentPeriod:check([islanders, { ...sharks, period:{ number:2 } }]),
      noMinutes:check([play('Penalty Shot', '12', '0'), sharks]),
    };
  });
  expect(result).toEqual({
    fight:{ line:'PIM SJ 11 · NYI 7', underlined:['SJ 11', 'NYI 7'] },
    unequal:{ line:'PIM SJ 11 · NYI 7', underlined:['SJ 11', 'NYI 7'] },
    separate:{ line:'PIM SJ 11 · NYI 7', underlined:['SJ 11'] },
    restart:{ line:'PIM SJ 11 · NYI 7', underlined:['SJ 11'] },
    differentPeriod:{ line:'PIM SJ 11 · NYI 7', underlined:['SJ 11'] },
    noMinutes:{ line:'PIM SJ 11 · NYI 7', underlined:['SJ 11'] },
  });
});

test('NHL empty net requires a confirmed extra skater', async ({ page }) => {
  const r = await page.evaluate(() => {
    // ESPN at 13:51 of the second: DiVincentiis was on the ice before he had a goalie line.
    const skaters = ['4233878', '3988847', '4316970', '4697401', '4697392', '3899952'];
    const starter = '4268767', relief = '5149847';
    const group = (name, ids) => ({ name, athletes:ids.map(id => ({ athlete:{ id } })) });
    const check = (ids, { goalies = [starter], plays = [], period = 2, state = 'in' } = {}) => {
      const g = { league:'nhl', state, comp:{ status:{ period, displayClock:'13:51' } },
        away:{ team:{ id:'18', abbreviation:'SJ' } }, home:{ team:{ id:'28', abbreviation:'WPG' } },
        s:{ plays, boxscore:{ players:[{ team:{ id:'28' }, statistics:[group('skaters', skaters), group('goalies', goalies)] }] },
          onIce:[{ teamId:'28', entries:ids.map(athleteid => ({ athleteid })) }] } };
      return nhlEmptyNets(g).map(t => t.abbr);
    };
    const five = skaters.slice(0, 5);
    const penalty = { team:{ id:'28' }, period:{ number:2 }, clock:{ displayValue:'6:00' },
      type:{ text:'Minor', penaltyMinutes:2, penaltyType:'Minor' } };
    const bothPenalized = [penalty, { ...penalty, team:{ id:'18' }, clock:{ displayValue:'5:00' } }];
    return {
      goalieChange:check([...five, relief]),
      confirmedRelief:check([...five, relief], { goalies:[starter, relief] }),
      incomplete:check(five),
      duplicate:check([...five, five[0]]),
      pulled:check(skaters),
      shorthandedPull:check(five, { plays:[penalty] }),
      fourOnFourPull:check(five, { plays:bothPenalized }),
      fourOnFourIncomplete:check(five.slice(0, 4), { plays:bothPenalized }),
      fourOnFourGoalieChange:check([...five.slice(0, 4), relief], { plays:bothPenalized }),
      overtimePull:check(skaters.slice(0, 4), { period:4 }),
      shootout:check(skaters, { period:5 }),
      final:check(skaters, { state:'post' }),
    };
  });
  expect(r).toEqual({ goalieChange:[], confirmedRelief:[], incomplete:[], duplicate:[], pulled:['WPG'],
    shorthandedPull:['WPG'], fourOnFourPull:['WPG'], fourOnFourIncomplete:[], fourOnFourGoalieChange:[],
    overtimePull:['WPG'], shootout:[], final:[] });
});

test('NHL three stars render from ESPN featured athletes', async ({ page }) => {
  const r = await page.evaluate(() => {
    const ath = (id, name) => ({ id, displayName: name });
    const g = { league: 'nhl', state: 'post', s: { boxscore: { players: [] } }, byId: () => null,
      comp: { status: { featuredAthletes: [{ name: 'firstStar', athlete: ath('1', 'A One'), team: { id: '18' } }, { name: 'secondStar', athlete: ath('2', 'B Two'), team: { id: '37' } },
        { name: 'thirdStar', athlete: ath('3', 'C Three'), team: { id: '18' } }, { name: 'winningGoalie', athlete: ath('4', 'D Four') }] } } };
    const el = document.createElement('div'); el.innerHTML = nhlThreeStars(g);
    return { names: [...el.querySelectorAll('.nm')].map(e => e.textContent), note: el.querySelector('.note')?.textContent, map: Object.values(nhlStarMap(g)).map(x => x.n) };
  });
  expect(r.names).toEqual(['A One', 'B Two', 'C Three']);
  expect(r.note).toBe('Win: D Four');
  expect(r.map).toEqual([1, 2, 3]);
});

test('football scoring tags and hockey goal tags', async ({ page }) => {
  const r = await page.evaluate(() => {
    // hockey plays come from the model (js/hockey.js): ESPN's play in, hockeyGoalTag on the model's play
    const hockey = p => hockeyFromEspn({ plays:[{ type:{ text:'Goal' }, ...p }] }).plays[0];
    const tag = (league, p) => {
      const el = document.createElement('div');
      el.innerHTML = isHockey(league) ? hockeyGoalTag(hockey(p)) : scoringSummary({ league, s:{ scoringPlays:[p] }, byId:() => null });
      return el.querySelector('.gstr')?.textContent || '';
    };
    return {
      td: tag('nfl', { scoringType: { name: 'touchdown' } }), fg: tag('college-football', { scoringType: { name: 'field-goal' } }), safety: tag('nfl', { scoringType: { name: 'safety' } }),
      nbaNone: tag('nba', { scoringType: { name: 'touchdown' } }),
      pp: tag('nhl', { scoringPlay: true, strength: { abbreviation: 'power-play' } }), sh: tag('nhl', { scoringPlay: true, strength: { abbreviation: 'short-handed' } }),
      en: tag('nhl', { scoringPlay: true, strength: { abbreviation: 'empty-net' } }), even: tag('nhl', { scoringPlay: true, strength: { abbreviation: 'even-strength' } }),
    };
  });
  expect(r).toEqual({ td: 'TD', fg: 'FG', safety: 'Safety', nbaNone: '', pp: 'Power-play goal', sh: 'Shorthanded goal', en: 'Empty-net goal', even: '' });
});

test('preview streaks: games he sat out are skipped and a miss ends the streak', async ({ page }) => {
  const r = await page.evaluate(() => {
    const log = st => ({ st, date: new Date() });
    const px = { logs: {
      b1: [log({ minutes: '34', points: '25' }), log({ minutes: '0', points: '0' }), log({ minutes: '30', points: '22' }), log({ minutes: '31', points: '21' }), log({ minutes: '29', points: '10' }), log({ minutes: '33', points: '30' })],
      q1: [log({ passingYards: '320', passingTouchdowns: '1', interceptions: '1' }), log({ passingYards: '305', passingTouchdowns: '0', interceptions: '1' }), log({ passingYards: '250', passingTouchdowns: '3', interceptions: '1' }), log({ passingYards: '400', interceptions: '0' })],
    } };
    const p = (id, vals) => ({ id, vals: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, { value: v }])) });
    const out = {
      ball: pxStreaksFor({ league: 'nba', px }, { p: p('b1', { avgPoints: 22 }), role: 'ball', rank: 1 }),
      qb: pxStreaksFor({ league: 'nfl', px }, { p: p('q1', {}), role: 'qb', rank: 1 }),
    };
    return out;
  });
  expect(r.ball.map(x => x.text)).toEqual(['20+ points in 3 straight games']);
  expect(r.qb).toEqual([
    { hot: true, kind: 'pass300', n: 2, stats: ['passingYards'], text: '300+ passing yards in 2 straight games' },
    { hot: false, kind: 'int', n: 3, stats: ['interceptions'], text: 'an interception in 3 straight games' },
  ]);
});

test('streaks for every sport track tonight: basketball, football and baseball', async ({ page }) => {
  const r = await page.evaluate(() => {
    const log = st => ({ st, date: new Date() });
    const px = { logs: {
      h1: Array.from({ length: 8 }, (_, i) => log({ atBats: '4', hits: i < 7 ? '1' : '0', walks: '0', homeRuns: i < 2 ? '1' : '0' })),
      h2: Array.from({ length: 7 }, () => log({ atBats: '4', hits: '0', walks: '1' })),
      sp: [log({ innings: '7.0', earnedRuns: '0' }), log({ innings: '6.1', earnedRuns: '1' }), log({ innings: '8.0', earnedRuns: '1' })],
      short: [log({ innings: '2.0', earnedRuns: '8' }), log({ innings: '7.0', earnedRuns: '0' }), log({ innings: '7.0', earnedRuns: '0' }), log({ innings: '7.0', earnedRuns: '0' })],
    } };
    const p = id => ({ id, vals: {} });
    const bat = pxStreaksFor({ league: 'mlb', px }, { p: p('h1'), role: 'bat', rank: 1 });
    const cold = pxStreaksFor({ league: 'mlb', px }, { p: p('h2'), role: 'bat', rank: 2 });
    const sp = pxStreaksFor({ league: 'mlb', px }, { p: p('sp'), role: 'sp', rank: 1 });
    const short = pxStreaksFor({ league: 'mlb', px }, { p: p('short'), role: 'sp', rank: 1 }); // a 2-inning, 8-run start counts
    // tonight, from box scores
    const box = (cats) => ({ s: { boxscore: { players: [{ team: { id: '1' }, statistics: cats }] } } });
    const nba = pxTonight(box([{ keys: ['minutes', 'points', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'rebounds', 'assists'], athletes: [{ athlete: { id: 'b1' }, stats: ['30', '24', '4-9', '11', '3'] }] }]));
    const mlb = pxTonight(box([
      { type: 'batting', keys: ['hits-atBats', 'atBats', 'runs', 'hits', 'RBIs', 'homeRuns', 'walks'], athletes: [{ athlete: { id: 'h1' }, stats: ['0-2', '2', '0', '0', '0', '0', '0'] }] },
      { type: 'pitching', keys: ['fullInnings.partInnings', 'hits', 'runs', 'earnedRuns'], athletes: [{ athlete: { id: 'sp' }, stats: ['6.1', '5', '2', '2'] }, { athlete: { id: 'h1' }, stats: ['1.0', '3', '1', '1'] }] }]));
    const fb = pxTonight(box([
      { name: 'passing', keys: ['completions/passingAttempts', 'passingYards', 'passingTouchdowns', 'interceptions', 'sacks-sackYardsLost'], athletes: [{ athlete: { id: 'q1' }, stats: ['20/30', '310', '1', '0', '2-14'] }] },
      { name: 'interceptions', keys: ['interceptions', 'interceptionYards'], athletes: [{ athlete: { id: 'q1' }, stats: ['1', '20'] }] }]));
    const live = { state: 'in' }, final = { state: 'post' };
    const tn = (g, kind, n, t) => pxStreakTonight(g, '1', { kind, n }, t)?.text ?? null;
    return {
      bat: bat.map(x => [x.kind, x.n]), cold: cold.map(x => [x.kind, x.n]), sp: sp.map(x => x.kind), short: short.map(x => x.kind),
      noMilestones: pxMilestones({ league: 'mlb', s: {} }),
      nbaPts: tn(live, 'pts20', 3, nba.b1), nbaDd: tn(live, 'dd', 3, nba.b1), nbaThrees: tn(final, 'threes', 4, nba.b1),
      hitsLive: tn(live, 'hits', 7, mlb.h1), hitsFinal: tn(final, 'hits', 7, mlb.h1), mlbHits: mlb.h1.hits, mlbPitchHits: mlb.h1.p_hits,
      era: tn(live, 'era', 0, mlb.sp),
      noInt: tn(final, 'noInt', 4, fb.q1), pass300: tn(live, 'pass300', 2, fb.q1), defInts: fb.q1.def_interceptions,
    };
  });
  expect(r.bat).toEqual([['hits', 7], ['hr', 2]]);
  expect(r.cold).toEqual([['noHits', 7]]);
  expect(r.sp).toEqual(['era']);
  expect(r.short).toEqual([]);                          // 8 ER in 16 IP: 4.50, neither hot nor cold
  expect(r.noMilestones).toBe('');
  expect(r.nbaPts).toBe('extended to 4 tonight');
  expect(r.nbaDd).toBe('extended to 4 tonight');      // 24 points and 11 rebounds
  expect(r.nbaThrees).toBe('extended to 5 tonight');
  expect(r.hitsLive).toBe('0 hits so far tonight');
  expect(r.hitsFinal).toBe('ended at 7 tonight');
  expect(r.mlbHits).toBe(0); expect(r.mlbPitchHits).toBe(3); // a two-way player's hits allowed don't count as his hits
  expect(r.era).toBe('2 ER in 6.1 IP tonight');
  expect(r.noInt).toBe('extended to 5 tonight');       // the defensive interception isn't one he threw
  expect(r.defInts).toBe(1);
  expect(r.pass300).toBe('extended to 3 tonight');
});

test('preview milestones: skips out players and negative paces, counts this game, singular units', async ({ page }) => {
  const texts = await page.evaluate(() => {
    const p = (id, name, vals) => ({ id, name, pos: 'QB', vals: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, { value: v }])) });
    const px = { playersDone: true, careerDone: true, logs: {},
      players: {
        '25': { passing: [p('q1', 'Starter', { passingYards: 3000, passingTouchdowns: 20, sacks: 20, gamesPlayed: 10 }), p('q2', 'Hurt QB', { passingYards: 3500, passingTouchdowns: 25, gamesPlayed: 10 })],
                rushing: [p('q1', 'Starter', { rushingYards: -20, gamesPlayed: 10 })],
                receiving: [p('w1', 'Slot Guy', { receptions: 50, gamesPlayed: 10 })] },
        '13': {} },
      // q1's 98 "sacks" are sacks he took (2 from 100: no milestone); w1 is 15 receptions from 400 at 5 a game (3 games: past the limit)
      career: { q1: { passingYards: 19800, passingTouchdowns: 99, rushingYards: 990, gamesPlayed: 49, sacks: 98 }, q2: { passingYards: 29900, gamesPlayed: 99 }, w1: { receptions: 385, gamesPlayed: 60 } } };
    const g = { league: 'nfl', px, s: { injuries: [{ team: { id: '25' }, injuries: [{ status: 'Out', athlete: { id: 'q2' } }] }] },
      away: { team: { id: '25', abbreviation: 'SF' } }, home: { team: { id: '13', abbreviation: 'LV' } } };
    const el = document.createElement('div'); el.innerHTML = pxMilestones(g);
    return [...el.querySelectorAll('.meta')].map(e => e.textContent);
  });
  expect(texts).toEqual([
    'This would be his 50th career game',
    "200 passing yards from 20,000 career passing yards · about 1 game at this season's pace",
    "1 TD pass from 100 career TD passes · about 1 game at this season's pace",
  ]);
});

test('a game between two of my teams shows once and under both team filters', async ({ page }) => {
  const r = await page.evaluate(() => {
    const ev = id => ({ id, date: new Date(Date.now() + 2 * 864e5).toISOString(), competitions: [{ status: { type: { state: 'pre' } }, competitors: [
      { homeAway: 'home', team: { id: '11', abbreviation: 'ATH', displayName: 'Athletics' } }, { homeAway: 'away', team: { id: '26', abbreviation: 'SF', displayName: 'San Francisco Giants' } }] }] });
    const a = { key: 'giants', league: 'mlb' }, b = { key: 'athletics', league: 'mlb' };
    const games = mergeGames([[norm(ev('1'), a), norm(ev('2'), a)], [norm(ev('1'), b)]]);
    return { n: games.length, keys: games.find(g => g.id === '1').keys, giants: buckets(games, 'giants').upcoming.length, athletics: buckets(games, 'athletics').upcoming.map(g => g.id) };
  });
  expect(r).toEqual({ n: 2, keys: ['giants', 'athletics'], giants: 2, athletics: ['1'] });
});

test('requests time out instead of hanging, and one league scoreboard request is shared', async ({ page }) => {
  let scoreboards = 0;
  await page.route(/never-answers/, () => {}); // left pending on purpose
  await page.route(/football\/nfl\/scoreboard$/, async r => { scoreboards++; await new Promise(res => setTimeout(res, 300));
    await r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"events":[{"id":"x"}]}' }); });
  const r = await page.evaluate(async () => {
    const timedOut = await getJSON('https://site.api.espn.com/never-answers', { timeout: 500 }).then(() => 'answered', e => e.message);
    const [a, b] = await Promise.all([leagueScoreboard('nfl'), leagueScoreboard('nfl')]);
    const mapped = await Promise.all(['https://site.api.espn.com/football/nfl/scoreboard'].map(getJSON)); // .map passes an index, which must not become a time limit
    await leagueScoreboard('nfl'); // after the first settles, a fresh request
    return { timedOut, same: a === b, ids: a.events.map(e => e.id), mapped: mapped[0].events.length };
  });
  expect(r).toEqual({ timedOut: 'timed out', same: true, ids: ['x'], mapped: 1 });
  expect(scoreboards).toBe(3);
});

test('ESPN text is escaped before it reaches the page', async ({ page }) => {
  const r = await page.evaluate(() => {
    const evil = '<img src=x onerror="window.pwned=1">';
    const ev = { id: '1"><b>', date: new Date().toISOString(), competitions: [{ status: { type: { state: 'pre', shortDetail: evil } }, venue: { fullName: evil }, competitors: [
      { homeAway: 'home', team: { id: '1', abbreviation: evil, displayName: evil, logo: 'javascript:alert(1)' } }, { homeAway: 'away', team: { id: '2', abbreviation: 'B', displayName: evil } }] }] };
    const el = document.createElement('div');
    el.innerHTML = card(norm(ev, { key: 'browns', league: 'nfl', color: 'red' }));
    return { injected: el.querySelectorAll('img[onerror], b').length, badSrc: [...el.querySelectorAll('img')].some(i => !i.getAttribute('src').startsWith('https://')), text: el.textContent.includes('<img') };
  });
  expect(r).toEqual({ injected: 0, badSrc: false, text: true });
});

test('home cards show record, division rank and streak from the standings', async ({ page }) => {
  const r = await page.evaluate(() => {
    const stat = (name, value, displayValue) => ({ name, value, displayValue: displayValue ?? String(value) });
    const entry = (id, abbr, st) => ({ team: { id, abbreviation: abbr, displayName: abbr }, stats: st });
    const nhl = { children: [{ name: 'Western Conference', children: [{ name: 'Pacific Division', standings: { entries: [ // ESPN's order isn't rank order
      entry('18', 'SJ', [stat('wins', 12), stat('losses', 10), stat('otLosses', 3), stat('points', 27), stat('gamesPlayed', 25), stat('streak', 3, 'W3')]),
      entry('37', 'VGK', [stat('wins', 15), stat('losses', 6), stat('otLosses', 4), stat('points', 34), stat('gamesPlayed', 25), stat('streak', 1, 'L1')]),
    ] } }] }] };
    const nba = { children: [{ name: 'Western Conference', children: [{ name: 'Pacific', standings: { entries: [
      entry('9', 'GS', [stat('wins', 10), stat('losses', 9), stat('winPercent', 10 / 19), stat('streak', 2, 'L2')]),
      entry('13', 'LAL', [stat('wins', 14), stat('losses', 5), stat('winPercent', 14 / 19), stat('streak', 2, 'T2')]),
    ] } }] }] };
    const mlb = { children: [{ name: 'National League', children: [{ name: 'National League West', standings: { entries: [
      entry('26', 'SF', [stat('wins', 0), stat('losses', 0), stat('gamesPlayed', 0)]), // before opening day
    ] } }] }] };
    const cfb = { children: [{ name: 'Atlantic Coast Conference', standings: { entries: [
      entry('2390', 'MIA', [{ name: 'overall', summary: '10-0' }, stat('streak', 10, 'W10')]),
      entry('24', 'STAN', [{ name: 'overall', summary: '7-5' }, stat('streak', 4, 'W4')]),
      entry('150', 'DUKE', [{ name: 'overall', summary: '0-0' }]),
    ] } }, { name: 'FBS Independents', standings: { entries: [
      entry('87', 'ND', [{ name: 'overall', summary: '10-2' }, stat('streak', 2, 'W2')]),
    ] } }] };
    const pick = m => Object.fromEntries([...m].map(([id, { gp, streakCode, ...v }]) => [id, v]));
    const out = { nhl: pick(standingsByTeam('nhl', nhl)), nba: pick(standingsByTeam('nba', nba)), mlb: pick(standingsByTeam('mlb', mlb)), cfb: pick(standingsByTeam('college-football', cfb)) };
    // rendered on a card: future NBA games come without records
    cardStandings.set('nba', { at: Date.now(), value: standingsByTeam('nba', nba) });
    const side = (id, abbr) => ({ id, abbr, name: abbr, short: abbr, logo: '', score: null, winner: false, record: '' });
    const g = st => ({ id: '1', league: 'nba', team: { league: 'nba', color: 'red' }, state: st, date: new Date(Date.now() + 864e5), detail: '', home: side('9', 'GS'), away: side('13', 'LAL'), broadcast: '', venue: '' });
    const el = document.createElement('div');
    el.innerHTML = card(g('pre'));
    out.pre = [...el.querySelectorAll('.trow .nm')].map(n => n.textContent);
    el.innerHTML = card({ ...g('post'), home: { ...side('9', 'GS'), score: '100', record: '11-9' }, away: { ...side('13', 'LAL'), score: '98', record: '14-6' } });
    out.post = [...el.querySelectorAll('.trow .nm')].map(n => n.textContent);
    el.innerHTML = card({ ...g('pre'), seasonType: 1 });
    out.preseason = el.querySelectorAll('.tsub').length;
    const league = 'college-football';
    cardStandings.set(league, { at: Date.now(), value: standingsByTeam(league, cfb) });
    out.cfbCards = ['pre', 'in'].map(state => {
      el.innerHTML = card({ ...g(state), league, team: { league, color: 'red' }, home: side('2390', 'MIA'), away: side('24', 'STAN') });
      return [...el.querySelectorAll('.trow .nm')].map(n => n.textContent);
    });
    cardStandings.set('nhl', { at: Date.now(), value: standingsByTeam('nhl', nhl) });
    const hockey = { ...g('pre'), league: 'nhl', team: { league: 'nhl', color: 'teal' }, home: { ...side('18', 'SJ'), record: '12-10-3' }, away: side('37', 'VGK') };
    el.innerHTML = card(hockey);
    out.nhlRecs = [...el.querySelectorAll('.trow .rec')].map(n => n.textContent); // ESPN's schedule record has no points; the standings one does
    out.streaks = ['W1', 'L4', 'OT1', 'OTL2', 'W0', ''].map(streakText);
    cardStandings.clear();
    return out;
  });
  expect(r.nhl).toEqual({ '37': { record: '15-6-4, 34 PTS', rank: '1st in Pacific', streak: 'Lost last game' }, '18': { record: '12-10-3, 27 PTS', rank: '2nd in Pacific', streak: 'Won 3 straight' } });
  expect(r.nba['9']).toEqual({ record: '10-9', rank: '2nd in Pacific', streak: 'Lost 2 straight' });
  expect(r.nba['13'].streak).toBe('Tied 2 straight');
  expect(r.streaks).toEqual(['Won last game', 'Lost 4 straight', 'Lost last game in OT', 'Lost 2 straight in OT', '', '']);
  expect(r.mlb).toEqual({});
  expect(r.cfb).toEqual({
    '87': { record: '10-2', rank: '', streak: 'Won 2 straight' },
    '2390': { record: '10-0', rank: '1st in ACC', streak: 'Won 10 straight' },
    '24': { record: '7-5', rank: '2nd in ACC', streak: 'Won 4 straight' },
  });
  const collegeTeams = ['STAN7-52nd in ACC · Won 4 straight', 'MIA10-01st in ACC · Won 10 straight'];
  expect(r.cfbCards).toEqual([collegeTeams, collegeTeams]);
  expect(r.pre).toEqual(['LAL14-51st in Pacific · Tied 2 straight', 'GS10-92nd in Pacific · Lost 2 straight']);
  expect(r.nhlRecs).toEqual(['15-6-4, 34 PTS', '12-10-3, 27 PTS']);
  expect(r.post).toEqual(['LAL14-61st in Pacific · Lost last game', 'GS11-92nd in Pacific · Won last game']);
  expect(r.preseason).toBe(0);
});

test('break clock: halftime, intermissions, quarter and inning breaks, and timeouts', async ({ page }) => {
  const r = await page.evaluate(() => {
    const now = Date.now(), ago = sec => new Date(now - sec * 1000).toISOString();
    const g = (league, name, period, plays, extra = {}) => {
      const st = { state:'in', name, shortDetail:extra.detail || '' }, comp = { status:{ period, type:st } };
      const s = { header:{ season:{ type:extra.playoffs ? 3 : 2 }, competitions:[comp] }, ...(extra.drives ? { drives:{ previous:[{ plays }] } } : { plays }) };
      return { league, state:'in', s, st, comp, home:{ score:'2' }, away:{ score:'2' } };
    };
    const show = league => { const b = breakInfo(league); return b && `${b.kind} ${breakText(b, now)}`; };
    return {
      cfbHalf: show(g('college-football', 'STATUS_HALFTIME', 2, [{ id: '1', type: { text: 'End of Half' }, wallclock: ago(16 * 60) }], { drives: true })),
      nflQuarter: show(g('nfl', 'STATUS_END_PERIOD', 1, [{ id: '2', type: { text: 'End Period' }, wallclock: ago(30) }], { drives: true })),
      cfbQuarter: show(g('college-football', 'STATUS_IN_PROGRESS', 1, [{ id: '1b', type: { text: 'End Period' }, wallclock: ago(20) }], { drives: true, detail: 'End of 1st' })),
      nbaHalf: show(g('nba', 'STATUS_HALFTIME', 2, [{ id: '3', type: { text: 'End Period' }, wallclock: ago(60) }])),
      nbaTimeout: show(g('nba', 'STATUS_IN_PROGRESS', 3, [{ id: '4', type: { text: 'Full Timeout' }, text: 'Warriors Full timeout', wallclock: ago(45) }])),
      nbaPlaying: show(g('nba', 'STATUS_IN_PROGRESS', 3, [{ id: '5', type: { text: 'Jump Shot' }, wallclock: ago(5) }])),
      nhlFirst: show(g('nhl', 'STATUS_END_PERIOD', 1, [{ id: '6', type: { text: 'End Period' }, wallclock: ago(3 * 60) }])),
      nhlBeforeOt: show(g('nhl', 'STATUS_END_PERIOD', 3, [{ id: '7', type: { text: 'End Period' }, wallclock: ago(20) }])),
      nhlPlayoffOt: show(g('nhl', 'STATUS_END_PERIOD', 3, [{ id: '8', type: { text: 'End Period' }, wallclock: ago(20) }], { playoffs: true })),
      mlbMiddle: show(g('mlb', 'STATUS_IN_PROGRESS', 5, [{ id: '9', type: { text: 'End Inning' }, wallclock: ago(40) }], { detail: 'Mid 5th' })),
      overdue: show(g('nfl', 'STATUS_HALFTIME', 2, [{ id: '10', type: { text: 'End of Half' }, wallclock: ago(15 * 60) }], { drives: true })),
      noWallclock: show(g('wnba', 'STATUS_HALFTIME', 2, [{ id: '11', type: { text: 'End Period' } }])), // timed from when the page first saw it
    };
  });
  expect(r).toEqual({
    cfbHalf: 'Halftime ~4:00 left', cfbQuarter: 'Break ~1:40 left', nflQuarter: 'Break ~1:30 left', nbaHalf: 'Halftime ~14:00 left',
    nbaTimeout: 'Timeout ~1:15 left', nbaPlaying: null,
    nhlFirst: 'Intermission ~15:00 left', nhlBeforeOt: 'Intermission ~0:40 left', nhlPlayoffOt: 'Intermission ~17:40 left',
    mlbMiddle: 'Between innings ~1:40 left', overdue: 'Halftime Back any moment', noWallclock: 'Halftime ~15:00 left',
  });
});

test('break clock uses NHL team timeout length and keeps TV timeouts separate', async ({ page }) => {
  const clocks = await page.evaluate(() => {
    const now = Date.now();
    const wallclock = new Date(now - 10_000).toISOString();
    const show = (text, secondsLater = 0) => {
      const play = { id: text, type: { text: 'Stoppage' }, text, wallclock };
      const g = { league: 'nhl', state: 'in', st: { name: 'STATUS_IN_PROGRESS' }, comp: { status: { period: 3 } }, s: { plays: [play] } };
      const b = breakInfo(g);
      return b && breakText(b, now + secondsLater * 1000);
    };
    return {
      home: show('Timeout - Home'), visitor: show('Timeout - Visitor'), tv: show('TV Timeout'),
      expired: show('Timeout - Home', 20), other: show('Goalie Stopped Shot'),
    };
  });
  expect(clocks).toEqual({ home: '~0:20 left', visitor: '~0:20 left', tv: '~1:50 left', expired: 'Back any moment', other: null });
});

test('NHL: a likely TV timeout at the first stoppage past 6, 10 or 14 minutes, even when ESPN logs none', async ({ page }) => {
  const r = await page.evaluate(() => {
    const play = (type, clock, text, period = 1) => ({ id: `${type}${clock}${text}`, type: { text: type }, period: { number: period }, clock: { displayValue: clock }, text, wallclock: new Date(Date.now() - 5000).toISOString() });
    const g = plays => ({ league: 'nhl', state: 'in', st: { name: 'STATUS_IN_PROGRESS' }, comp: { status: { period: plays[plays.length - 1].period.number, displayClock: '8:45' } },
      s: { plays, header: { season: { type: 2 } } }, away: { team: { id: '18', abbreviation: 'SJ' } }, home: { team: { id: '17', abbreviation: 'COL' } } });
    const kind = plays => breakInfo(g(plays))?.kind || null;
    const out = {
      // first stoppage after 10:00: the TV timeout ESPN didn't log
      first: kind([play('Stoppage', '9:40', 'Offside'), play('Face Off', '9:40', 'faceoff'), play('Stoppage', '11:15', 'Puck in Crowd')]),
      // a stoppage at 10:20 already took the 10-minute TV timeout
      second: kind([play('Stoppage', '10:20', 'Offside'), play('Face Off', '10:20', 'faceoff'), play('Stoppage', '11:15', 'Puck in Crowd')]),
      icing: kind([play('Stoppage', '11:15', 'Icing')]),
      beforeMark: kind([play('Stoppage', '5:30', 'Offside')]),
      playing: kind([play('Stoppage', '11:15', 'Puck in Crowd'), play('Face Off', '11:15', 'faceoff')]),
      // a minor at 5:00: the 6:10 stoppage is on the power play, so the TV timeout waits for 7:10, at even strength
      afterPP: kind([{ ...play('Interference', '5:00', 'Interference'), team: { id: '17' }, type: { text: 'Interference', penaltyMinutes: '2', penaltyType: 'Minor' } },
        play('Stoppage', '6:10', 'Offside'), play('Face Off', '6:10', 'faceoff'), play('Stoppage', '7:10', 'Puck in Crowd')]),
      duringPP: kind([{ ...play('Interference', '5:00', 'Interference'), team: { id: '17' }, type: { text: 'Interference', penaltyMinutes: '2', penaltyType: 'Minor' } },
        play('Stoppage', '6:10', 'Offside')]),
    };
    return out;
  });
  expect(r).toEqual({ first: 'TV timeout', second: null, icing: null, beforeMark: null, playing: null, afterPP: 'TV timeout', duringPP: null });
});

test('NFL two-minute warning counts down, logged or not yet logged', async ({ page }) => {
  const r = await page.evaluate(() => {
    const now = Date.now();
    const play = (id, type, clock, period = 4, typeId = '5') => ({ id, type: { id: typeId, text: type }, period: { number: period }, clock: { displayValue: clock }, text: type, wallclock: new Date(now - 10_000).toISOString() });
    const game = (plays, displayClock = '2:00', period = 4, league = 'nfl') => {
      const comp = { status:{ period, displayClock, type:{ name:'STATUS_IN_PROGRESS', state:'in' } } };
      return { league, state:'in', comp, s:{ header:{ competitions:[comp] }, drives:{ previous:[{ plays }] } } };
    };
    const show = (...args) => { const b = breakInfo(game(...args)); return b && `${b.kind} ${breakText(b, now)}`; };
    const rush = play('1', 'Rush', '2:34'), warn = play('2', 'Two-minute warning', '2:00', 4, '75');
    return {
      logged: show([rush, warn]),
      firstHalf: show([play('1', 'Rush', '2:34', 2), play('2', 'Two-minute warning', '2:00', 2, '75')], '2:00', 2),
      notYetLogged: show([rush]),
      thirdQuarter: show([play('1', 'Rush', '2:34', 3)], '2:00', 3),
      snapAt2: show([rush, warn, play('3', 'Rush', '2:00')]),         // play resumed: the next snap started at 2:00
      afterSnap: show([rush, warn, play('3', 'Rush', '2:00')], '1:55'),
      // inferred: the play before the warning ended 40 s ago, but the countdown starts when the page first sees the warning
      inferredStart: (() => { const old = play('9', 'Sack', '2:20', 2); old.wallclock = new Date(now - 40_000).toISOString();
        const b = breakInfo(game([old], '2:00', 2));
        return now - b.start < 5000; })(),
      label: breakClock({ brk:breakInfo(game([rush, warn])) }).includes('Two-minute warning · '),
    };
  });
  expect(r).toEqual({ logged: 'Two-minute warning ~2:30 left', firstHalf: 'Two-minute warning ~2:30 left', notYetLogged: 'Two-minute warning ~2:40 left',
    thirdQuarter: null, snapAt2: null, afterSnap: null, inferredStart: true, label: true });
});

test('break clock distinguishes NBA mandatory and additional timeouts within a period', async ({ page }) => {
  const clocks = await page.evaluate(() => {
    const now = Date.now();
    const play = (id, number, displayValue, type = 'Full Timeout', text = 'Warriors Full timeout') => ({
      id, period: { number }, clock: { displayValue }, type: { text: type }, text,
      wallclock: new Date(now - 15_000).toISOString(),
    });
    const show = (plays, broadcasts = [], period = 4) => {
      const g = { league: 'nba', state: 'in', st: { name: 'STATUS_IN_PROGRESS' }, comp: { status: { period }, broadcasts }, s: { plays } };
      const b = breakInfo(g);
      return b && breakText(b, now);
    };
    const earlier = [play('q3', 3, '1:30')];
    const first = play('first', 4, '10:15');
    const second = play('second', 4, '5:36');
    const extra = play('extra', 4, '2:29');
    const substitution = play('sub', 4, '2:29', 'Substitution', 'Substitution');
    const resumed = play('shot', 4, '2:16', 'Jump Shot', 'Player makes a jump shot');
    const challenge = play('review', 4, '2:16', "Coach's Challenge (Stands)", 'Warriors charged with a timeout');
    const national = [{ market: { type: 'National' }, media: { shortName: 'ESPN' } }];
    const leaguePass = [{ market: 'national', names: ['NBA League Pass'] }];
    return {
      local: show([...earlier, first], leaguePass), national: show([first, second], national),
      extra: show([first, second, extra]), substitution: show([first, second, extra, substitution]),
      resumed: show([first, second, extra, substitution, resumed]), challenge: show([challenge]),
      overtime: show([play('ot', 5, '1:05')], [], 5),
    };
  });
  expect(clocks).toEqual({ local: '~2:30 left', national: '~3:00 left', extra: '~1:00 left', substitution: '~1:00 left', resumed: null, challenge: null, overtime: '~1:45 left' });
});

test('break clock uses the NFL short timeout when it can distinguish one', async ({ page }) => {
  const clocks = await page.evaluate(() => {
    const now = Date.now();
    const play = (id, team, displayValue, number = 4, type = 'Timeout', description = '') => ({
      id, period: { number }, clock: { displayValue }, type: { text: type },
      text: description || `Timeout #1 by ${team} at 00:${displayValue.slice(-2)}.`,
      wallclock: new Date(now - 10_000).toISOString(),
    });
    const show = (plays, current) => {
      const drives = { previous: [{ plays }], current };
      const comp = { status:{ period:4, type:{ state:'in', name:'STATUS_IN_PROGRESS' } } };
      const g = { league:'nfl', state:'in', comp, s:{ header:{ competitions:[comp] }, drives } };
      const b = breakInfo(g);
      return b && breakText(b, now);
    };
    const first = play('first', 'CLE', '0:30');
    const second = play('second', 'SF', '0:30');
    const punt = play('punt', 'SF', '0:30', 4, 'Punt', 'The play was upheld. (Timeout #1.)');
    return {
      normal: show([first]), duplicate: show([first], { plays: [first] }),
      consecutive: show([first], { plays: [second] }), interveningPlay: show([first, punt, second]),
      differentClock: show([first, play('earlier', 'SF', '0:23')]),
      differentPeriod: show([play('q3', 'CLE', '0:30', 3), second]),
      explicit: show([play('short', 'SF', '0:30', 4, '30-Second Timeout')]),
      challenge: show([punt]),
    };
  });
  expect(clocks).toEqual({ normal: '~1:50 left', duplicate: '~1:50 left', consecutive: '~0:20 left', interveningPlay: '~1:50 left', differentClock: '~1:50 left', differentPeriod: '~1:50 left', explicit: '~0:20 left', challenge: null });
});

// Guard check: an ESPN endpoint that doesn't allow web pages (the team-info endpoint that once
// broke team pages) must be reported in these tests, the same way a phone's browser blocks it.
const { test: plain, expect: plainExpect } = require('@playwright/test');
const { relay } = require('./helpers');
plain('ESPN endpoints without browser access are reported, as a phone would block them', async ({ page }) => {
  const problems = [];
  await relay(page, problems);
  await page.goto('/#/');
  await page.evaluate(async () => {
    await fetch('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/5/schedule?seasontype=2'); // allowed
    await fetch('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/5').catch(() => {});      // not allowed
  });
  plainExpect(problems).toEqual([expect.stringContaining('/basketball/nba/teams/5 (no Access-Control-Allow-Origin header)')]);
});

test('NWSL: one league table with the playoff line after 8th, its own labels, routes and where to watch', async ({ page }) => {
  const r = await page.evaluate(() => {
    const stat = (name, value) => ({ name, value, displayValue: String(value) });
    // T3 and T4 are level on points; T4 has the better goal difference, T3 more wins
    const team = (i, pts, w, gd) => ({ team: { id: String(i), abbreviation: `T${i}`, displayName: `Team ${i}` },
      stats: [stat('points', pts), stat('wins', w), stat('losses', i), stat('ties', 2), stat('gamesPlayed', 30), stat('pointDifferential', gd), stat('pointsFor', 30)] });
    const entries = Array.from({ length: 16 }, (_, k) => team(k + 1, 60 - 3 * k, 18 - k, 20 - k));
    entries[2] = team(3, 50, 16, 5); entries[3] = team(4, 50, 15, 9);
    const d = { name: 'NWSL', children: [{ name: 'NWSL Regular Season', standings: { entries } }] };
    // loadStandings wraps a league with no conferences as one group holding one table
    const nwsl = { league: 'usa.nwsl', id: '16', sview: 'league', stand: { ...d, children: d.children.map(c => ({ ...c, children: [{ name: c.name, standings: c.standings }] })) } };
    const el = document.createElement('div');
    el.innerHTML = renderStandings(nwsl);
    const out = { tables: el.querySelectorAll('table.stand').length, cuts: [...el.querySelectorAll('table.stand tr.cut')].map(x => x.dataset.cut),
      chips: el.querySelectorAll('[data-sview]').length, note: el.querySelector('.panel .note')?.textContent || '',
      order: [...el.querySelectorAll('table.stand tbody tr .tlink')].slice(0, 5).map(a => a.getAttribute('href')),
      heads: [...el.querySelectorAll('table.stand th')].map(x => x.textContent).join(' ') };
    out.card = standingsByTeam('usa.nwsl', d).get('16');
    out.label = leagueLabel('usa.nwsl');
    out.soccer = isSoccer('usa.nwsl');
    out.urls = scheduleUrls('usa.nwsl', '/t/15360');
    out.routes = ['#/g/usa.nwsl/401853862', '#/t/usa.nwsl/15360/standings', '#/t/usa.1/182'].map(h => (location.hash = h, currentRoute()));
    location.hash = '#/';
    // where to watch: ESPN lists most NWSL broadcasts with no market; all of them are national
    const chi = { abbr: 'CHI', short: 'Stars' }, kc = { abbr: 'KC', short: 'Current' };
    const tv = names => bayArea('usa.nwsl', new Date('2026-05-02T23:00Z'), names.map(name => ({ name, market: '' })), chi, kc);
    out.tv = [tv(['ION']), tv(['NWSL+']), tv(['ESPN Deportes', 'ESPN2']), tv([])].map(x => x && `${x.lvl} ${x.label}`);
    return out;
  });
  expect(r.tables).toBe(1);
  expect(r.cuts).toEqual(['Playoffs']);
  expect(r.chips).toBe(0); // nothing to switch between, even with "Full league" remembered from another league
  expect(r.note).toContain('Line after 8th: playoffs cutoff');
  expect(r.order).toEqual(['#/t/usa.nwsl/1', '#/t/usa.nwsl/2', '#/t/usa.nwsl/4', '#/t/usa.nwsl/3', '#/t/usa.nwsl/5']); // goal difference before wins
  expect(r.heads).toBe('Team GP W L D PTS GF GA GD');
  expect(r.card).toMatchObject({ record: '3-16-2, 15 PTS', rank: '16th in NWSL' });
  expect([r.label, r.soccer]).toEqual(['NWSL', true]);
  expect(r.urls).toEqual(['/t/15360/schedule']);
  expect(r.routes).toMatchObject([{ name: 'game', league: 'usa.nwsl', id: '401853862' }, { name: 'team', league: 'usa.nwsl', id: '15360', tab: 'standings' }, { name: 'team', league: 'usa.1', id: '182' }]);
  expect(r.tv).toEqual(['2 ION', '2 NWSL+', '2 ESPN2', null]);
});

test('MLS standings: each conference table shows the playoff and wild-card cutoff lines', async ({ page }) => {
  const r = await page.evaluate(() => {
    const team = i => ({ team: { id: String(i), abbreviation: `T${i}`, displayName: `Team ${i}` },
      stats: [{ name: 'points', value: 60 - i }, { name: 'wins', value: 20 - i }, { name: 'losses', value: i }, { name: 'gamesPlayed', value: 34 }] });
    const conf = (name, from) => ({ name, children: [{ name, standings: { entries: Array.from({ length: 12 }, (_, k) => team(from + k)) } }] });
    const mls = { league: 'usa.1', id: '1', sview: 'division', stand: { name: 'MLS', children: [conf('Western Conference', 1), conf('Eastern Conference', 21)] } };
    const el = document.createElement('div');
    el.innerHTML = renderStandings(mls);
    return { cuts: el.querySelectorAll('table.stand tr.cut').length, note: el.querySelector('.panel .note')?.textContent || '' };
  });
  expect(r.cuts).toBe(4); // after 7th (playoffs) and 9th (wild card), in both conferences
  expect(r.note).toContain('Line after 7th: playoffs cutoff');
});

test('MLS: key events as plays, lineups, team stats, standings order, draws and records', async ({ page }) => {
  const r = await page.evaluate(() => {
    const out = {};
    const s = { keyEvents: [
      { id: '1', type: { text: 'Kickoff' }, text: 'First Half begins.', clock: { displayValue: '' }, wallclock: '2026-11-28T19:40:49Z' },
      { id: '2', type: { text: 'Goal' }, text: 'Goal! Houston 1, San Jose 0.', clock: { displayValue: "6'" }, team: { id: '6077' }, scoringPlay: true },
      { id: '3', type: { text: 'Start Delay' }, clock: { displayValue: "25'" } },
      { id: '4', type: { text: 'Goal' }, text: 'Goal! Houston 1, San Jose 1.', clock: { displayValue: "52'" }, team: { id: '191' }, scoringPlay: true },
    ], rosters: [
      { team: { id: '6077', abbreviation: 'HOU', displayName: 'Houston Dynamo FC' }, roster: [
        { starter: true, athlete: { shortName: 'J. Bond' }, position: { abbreviation: 'G' }, stats: [{ abbreviation: 'SV', displayValue: '2' }, { abbreviation: 'GA', displayValue: '1' }] }] },
      { team: { id: '191', abbreviation: 'SJ', displayName: 'San Jose Earthquakes' }, formation: '3-4-3', roster: [
        { starter: true, athlete: { shortName: 'P. Judd' }, position: { abbreviation: 'F' }, subbedOut: true, stats: [{ abbreviation: 'G', displayValue: '1' }, { abbreviation: 'SHOT', displayValue: '3' }] },
        { subbedIn: true, athlete: { shortName: 'B. Leroux' }, position: { abbreviation: 'M' }, stats: [] },
        { athlete: { shortName: 'P. Marie' }, position: { abbreviation: 'D' }, stats: [] },
        { starter: true, athlete: { shortName: 'E. Edwards' }, position: { abbreviation: 'G' }, stats: [{ abbreviation: 'SV', displayValue: '3' }] }] },
    ], boxscore: { teams: [
      { team: { id: '191' }, statistics: [{ name: 'possessionPct', displayValue: '56' }, { name: 'passPct', displayValue: '0.9' }, { name: 'totalShots', displayValue: '4' }] },
      { team: { id: '6077' }, statistics: [{ name: 'possessionPct', displayValue: '44' }, { name: 'passPct', displayValue: '0.8' }, { name: 'totalShots', displayValue: '9' }] },
    ] } };
    const m = soccerFromEspn(s);
    out.plays = m.plays.map(p => `${p.clock}|${p.text}|${p.scoring}`);
    const g = { league: 'usa.1', state: 'in', s, st: { name: 'STATUS_SECOND_HALF' }, comp: { status: { period: 2 } },
      away: { team: { id: '191', abbreviation: 'SJ' } }, home: { team: { id: '6077', abbreviation: 'HOU' } }, ac: '#00f', hc: '#f80' };
    g.byId = id => [g.away, g.home].find(c => String(c.team.id) === String(id));
    const el = document.createElement('div');
    el.innerHTML = soccerBox(g);
    out.box = [...el.querySelectorAll('.box')].map(b => [b.querySelector('.teamhead').textContent.trim(), [...b.querySelectorAll('td.pl')].map(t => t.textContent), b.querySelector('.note')?.textContent || '']);
    el.innerHTML = renderTeamStats(g);
    out.teamStats = [...el.querySelectorAll('.cmp .lbl')].map(l => `${l.previousElementSibling.textContent} ${l.textContent} ${l.nextElementSibling.textContent}`);
    el.innerHTML = scoringSummary(g);
    out.scoring = [...el.querySelectorAll('li .clk')].map(c => c.textContent);
    el.innerHTML = soccerPlayRow(g, m.plays[1]);
    out.playScore = el.querySelector('.scr').textContent;
    out.goalKinds = m.plays.filter(p => p.scoring).map(p => teamGoalKind(g, p.teamId)); // the Quakes are on the Bay Area view; Cleveland here, so neither is mine
    // standings: points, then wins, goal difference
    const row = (id, w, l, t, pts, gd) => ({ team: { id, abbreviation: id }, stats: [['wins', w], ['losses', l], ['ties', t], ['points', pts], ['gamesPlayed', w + l + t], ['pointDifferential', gd], ['pointsFor', 50]].map(([name, value]) => ({ name, value, displayValue: String(value) })) });
    const d = { children: [{ name: 'Western Conference', standings: { entries: [row('SEA', 12, 12, 10, 46, -2), row('POR', 13, 14, 7, 46, 1), row('SJ', 14, 10, 10, 52, 6)] } }] };
    out.order = [...standingsByTeam('usa.1', d)].map(([id, v]) => `${id} ${v.record} ${v.rank}`);
    out.urls = [scheduleUrls('usa.1', '/t/191'), scheduleUrls('usa.1', '/t/191', 'season=2025'), scheduleUrls('nhl', '/t/sj')];
    out.route = (location.hash = '#/g/usa.1/401933724', currentRoute());
    location.hash = '#/';
    return out;
  });
  expect(r.plays).toEqual(['|First Half begins.|false', "6'|Goal! Houston 1, San Jose 0.|true", "52'|Goal! Houston 1, San Jose 1.|true"]);
  expect(r.box).toEqual([
    ['San Jose Earthquakes3-4-3', ['P. JuddFoff', 'B. LerouxMsub', 'E. EdwardsG'], 'Unused substitutes: P. Marie'],
    ['Houston Dynamo FC', ['J. BondG'], ''],
  ]);
  expect(r.teamStats).toEqual(['56% Possession 44%', '4 Shots 9', '90% Pass accuracy 80%']);
  expect(r.scoring).toEqual(["6'", "52'"]);
  expect(r.playScore).toBe('');
  expect(r.goalKinds).toEqual([null, null]); // Cleveland view: neither team is mine, so no goal light
  expect(r.order).toEqual(['SJ 14-10-10, 52 PTS 1st in Western', 'POR 13-14-7, 46 PTS 2nd in Western', 'SEA 12-12-10, 46 PTS 3rd in Western']);
  expect(r.urls).toEqual([['/t/191/schedule'], ['/t/191/schedule?season=2025'], ['/t/sj/schedule?seasontype=2', '/t/sj/schedule?seasontype=3']]);
  expect(r.route).toMatchObject({ name: 'game', league: 'usa.1', id: '401933724' });
});

test('football field: score banner, who has the ball, the drive on the field, and possession on every play', async ({ page }) => {
  const r = await page.evaluate(() => {
    const BAL = { id: '33', abbreviation: 'BAL', displayName: 'Baltimore Ravens', shortDisplayName: 'Ravens', logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/bal.png' };
    const CLE = { id: '5', abbreviation: 'CLE', displayName: 'Cleveland Browns', shortDisplayName: 'Browns', logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/cle.png' }; // mine on the Cleveland view
    const play = (id, team, yte, endTeam, endYte, extra = {}) => ({ id, type: { text: extra.type || 'Rush' }, text: extra.text || `play ${id}`, period: { number: 1 }, clock: { displayValue: '10:00' },
      start: { team: { id: team }, yardsToEndzone: yte, downDistanceText: extra.dd }, end: { team: { id: endTeam }, yardsToEndzone: endYte, downDistanceText: extra.endDd, distance: 10 },
      scoringPlay: !!extra.scoring, statYardage: yte - endYte, scoringType: extra.scoring ? { name: extra.scoring } : undefined });
    const g = drives => {
      const x = { league: 'nfl', state: 'in', ac: '#241773', hc: '#ff3c00', away: { team: BAL }, home: { team: CLE }, s: { drives } };
      x.byId = id => [x.away, x.home].find(c => String(c.team.id) === String(id));
      return x;
    };
    const field = gg => { const el = document.createElement('div'); el.innerHTML = nflField(gg); return el; };
    const out = {};
    // Ravens (away, attacking right) just scored from their 25: banner, drive band to the goal line, no ball carrier
    const td = { id: 'd1', team: BAL, isScore: true, displayResult: 'Touchdown', description: '8 plays, 75 yards, 2:23', start: { yardLine: 75 }, end: { yardLine: 3 },
      plays: [play('1', '33', 75, '33', 60, { dd: '1st & 10 at BAL 25' }), play('2', '33', 4, '33', 0, { scoring: 'touchdown', dd: '1st & Goal at CLE 4', type: 'Passing Touchdown', text: '(12:40) No Huddle-Shotgun #8 L.Jackson pass complete to #4 Z.Flowers for 4 yards to the CLE00 TOUCHDOWN, clock 12:37 #9 J.Tucker kick attempt good (H: #7)' }), play('3', '33', 3, '33', 3, { type: 'Timeout' })] };
    let el = field(g({ previous: [td] }));
    out.oppScore = [el.querySelector('.fbscore')?.className, el.querySelector('.fbword')?.textContent, el.querySelector('.fbsub')?.textContent];
    const band = el.querySelector('svg rect.drive-band');
    out.band = band && [Number(band.getAttribute('x')), Number(band.getAttribute('width'))]; // from the BAL 25 (x=210) to the CLE goal line (x=660)
    // after the touchdown, ESPN's kickoff-only "drive" keeps the banner up until the Browns' first snap
    const kick = { id: 'dk', team: BAL, start: { yardLine: 0 }, plays: [play('k', '33', 65, '5', 75, { type: 'Kickoff', endDd: '1st & 10 at CLE 25' })] };
    el = field(g({ previous: [td, kick] }));
    out.afterKick = el.querySelector('.fbscore .fbword')?.textContent;
    // a timeout: ESPN's live situation has the ball but no down and distance, so the timeout's own (the down coming up) is used
    const timeoutDrive = { id: 'dt', team: CLE, start: { yardLine: 75 }, description: '2 plays, 15 yards',
      plays: [play('t1', '5', 75, '5', 60, { dd: '1st & 10 at CLE 25' }), play('t2', '5', 60, '5', 60, { type: 'Timeout', dd: '2nd & 5 at CLE 40' })] };
    { const gg = g({ previous: [timeoutDrive] }); gg.sit = { possession: '5', possessionText: 'CLE 40' }; const e2 = document.createElement('div'); e2.innerHTML = nflField(gg); out.timeout = e2.querySelector('.fbposs .fbword')?.textContent; }
    // after a punt, the Browns have the ball but no snap yet: their spot, no drive drawn
    const punt = { id: 'dp', team: BAL, displayResult: 'Punt', start: { yardLine: 75 }, plays: [play('p1', '33', 75, '33', 70, { dd: '1st & 10 at BAL 25' }), play('p2', '33', 70, '5', 80, { type: 'Punt', endDd: '1st & 10 at CLE 20' })] };
    el = field(g({ previous: [punt] }));
    out.afterPunt = [el.querySelector('.fbposs .fbword')?.textContent, !!el.querySelector('svg rect.drive-band'), el.querySelector('.fbposs img')?.getAttribute('alt')];
    // Browns (home, attacking left) drive after a touchback: kickoff caught in the end zone, first snap at the CLE 25, now at midfield
    const drive = { id: 'd2', team: CLE, start: { yardLine: 100 }, description: '3 plays, 25 yards',
      plays: [play('4', '33', 35, '5', 75, { type: 'Kickoff' }), play('5', '5', 75, '5', 60, { dd: '1st & 10 at CLE 25', text: '(12:00) #24 N.Chubb rush left for 15 yards gain to the CLE40' }), play('6', '5', 60, '5', 50, { dd: '1st & 10 at CLE 40', endDd: '1st & 10 at 50', text: 'N.Chubb right guard to 50 for 10 yards (R.Smith).' })] };
    el = field(g({ previous: [td, drive] }));
    out.poss = [el.querySelector('.fbposs .fbword')?.textContent, ...[...el.querySelectorAll('.fbposs .fbsub')].map(x => x.textContent)];
    const b2 = el.querySelector('svg rect.drive-band');
    out.band2 = b2 && [Number(b2.getAttribute('x')), Number(b2.getAttribute('width'))]; // midfield (x=360) to the CLE 25 (x=510)
    // a Browns touchdown is mine: the banner gets the goal light
    const mineTd = { ...drive, isScore: true, displayResult: 'Touchdown', plays: [...drive.plays, play('7', '5', 2, '5', 0, { scoring: 'touchdown' })] };
    el = field(g({ previous: [td, mineTd] }));
    out.mineScore = [el.querySelector('.fbscore')?.className, el.querySelector('.fbword')?.textContent, !!el.querySelector('.fbscore .goal-light')];
    // play-by-play rows say who had the ball; my touchdown gets the banner, theirs is muted
    const gg = g({ previous: [td, mineTd] });
    el.innerHTML = renderPlays({ ...gg, state: 'post' });
    out.rows = [...el.querySelectorAll('.plays li')].map(li => `${li.className.trim()}|${li.querySelector('.dd')?.textContent || ''}|${li.querySelector('.goal-banner')?.textContent || ''}`);
    return out;
  });
  expect(r.oppScore).toEqual(['fbscore', 'Touchdown', 'L.Jackson pass complete to Z.Flowers for 4 yards to the CLE00 TOUCHDOWN']);
  expect(r.band).toEqual([210, 450]);
  expect(r.afterKick).toBe('Touchdown');
  expect(r.timeout).toBe('2nd & 5 at CLE 40');
  expect(r.afterPunt).toEqual(['1st & 10 at CLE 20', false, 'CLE']);
  expect(r.poss).toEqual(['1st & 10 at 50', 'Drive: 3 plays, 25 yards', 'N.Chubb 2 rushes, 25 yds']);
  expect(r.band2).toEqual([360, 150]);
  expect(r.mineScore).toEqual(['fbscore mine', 'Touchdown!', true]);
  expect(r.rows).toEqual([
    '|BAL · 1st & 10 at BAL 25|', 'scoring goal-opp|BAL · 1st & Goal at CLE 4|', '|BAL|',
    '|BAL|', '|CLE · 1st & 10 at CLE 25|', '|CLE · 1st & 10 at CLE 40|', 'scoring goal-mine|CLE|Browns touchdown!',
  ]);
});

test('football play lists omit team attribution on neutral stoppages', async ({ page }) => {
  const { drives } = require('./fixtures/nfl-live-summary.json');
  const types = ['Official Timeout', 'Two-minute warning', 'End Period', 'Timeout', 'Penalty'];
  const feed = drives.previous.flatMap(drive => drive.plays);
  const plays = types.map(type => feed.find(play => play.type?.text === type));
  const result = await page.evaluate(plays => {
    const away = { team: { id: '3', abbreviation: 'CHI', logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/chi.png' } };
    const home = { team: { id: '8', abbreviation: 'DET', logo: 'https://a.espncdn.com/i/teamlogos/nfl/500/det.png' } };
    const drive = { id: '1', team: home.team, plays };
    const g = { league: 'nfl', state: 'in', away, home, s: { drives: { current: drive } },
      byId: id => [away, home].find(c => c.team.id === String(id)) };
    const rows = html => {
      const el = document.createElement('div');
      el.innerHTML = html;
      return [...el.querySelectorAll('.plays li')].reverse().map(li => ({
        text: li.querySelector('.txt').lastChild.textContent,
        logo: !!li.querySelector('img'),
        down: li.querySelector('.dd')?.textContent || '',
        clock: li.querySelector('.clk').textContent,
        score: li.querySelector('.scr').textContent,
      }));
    };
    return { latest: rows(recentPlays(g)), playByPlay: rows(renderPlays(g)) };
  }, plays);
  for (const rows of Object.values(result)) {
    expect(rows).toEqual(plays.map((play, i) => ({
      text: play.text,
      logo: i >= 3,
      down: ['', '', '', 'DET', 'DET · 2nd & 7 at DET 43'][i],
      clock: `Q${play.period.number} ${play.clock.displayValue}`,
      score: `${play.awayScore}–${play.homeScore}`,
    })));
  }
});

test('basketball and hockey play displays retain team logos only on attributed events', async ({ page }) => {
  const result = await page.evaluate(() => {
    const home = { team: { id: '1', logo: 'https://a.espncdn.com/i/teamlogos/nba/500/atl.png' } };
    const play = (type, text = type) => ({ type: { text: type }, text, team: home.team, period: { number: 2 } });
    const check = (league, plays, lastPlay) => {
      const g = { league, state: 'in', home, s: { plays }, byId: id => id === home.team.id ? home : undefined };
      const el = document.createElement('div');
      const logos = (html, selector) => {
        el.innerHTML = html;
        return [...el.querySelectorAll(selector)].map(row => !!row.querySelector('img'));
      };
      return {
        latest: logos(recentPlays(g), '.plays li'),
        playByPlay: logos(renderPlays(g), '.plays li'),
        lastPlay: logos(lastPlay(g), '.lastplay'),
      };
    };
    return {
      nba: check('nba', [play('Full Timeout'), play('Delay of Game'), play('Coach Challenge'),
        play('Ref-Initiated Review (Supported)'), play('Timeout', 'Official timeout at 2:15.')], nbaLive),
      nhl: check('nhl', [play('Hit'), play('Period End')], nhlLive),
    };
  });
  expect(result.nba).toEqual({ latest: [false, false, true, true, true], playByPlay: [false, false, true, true, true], lastPlay: [false] });
  expect(result.nhl).toEqual({ latest: [false, true], playByPlay: [false, true], lastPlay: [false] });
});

test('football field: a field-goal drive ends at the kick, a pick-six drive at the interception', async ({ page }) => {
  const r = await page.evaluate(() => {
    const BAL = { id: '33', abbreviation: 'BAL', displayName: 'Baltimore Ravens' }, CLE = { id: '5', abbreviation: 'CLE', displayName: 'Cleveland Browns' };
    const play = (id, team, yte, endTeam, endYte, extra = {}) => ({ id, type: { text: extra.type || 'Rush' }, text: extra.text || `play ${id}`, period: { number: 1 }, clock: { displayValue: '10:00' },
      start: { team: { id: team }, yardsToEndzone: yte, downDistanceText: '1st & 10' }, end: { team: { id: endTeam }, yardsToEndzone: endYte },
      scoringPlay: !!extra.scoring, statYardage: yte - endYte, scoringType: extra.scoring ? { name: extra.scoring } : undefined });
    const band = drive => {
      const x = { league: 'nfl', state: 'in', ac: '#241773', hc: '#ff3c00', away: { team: BAL }, home: { team: CLE }, s: { drives: { previous: [drive] } } };
      x.byId = id => [x.away, x.home].find(c => String(c.team.id) === String(id));
      const el = document.createElement('div'); el.innerHTML = nflField(x);
      const b = el.querySelector('svg rect.drive-band');
      return b && [Number(b.getAttribute('x')), Number(b.getAttribute('width'))];
    };
    // Browns (home, attacking left) from their 25 to a field goal from the BAL 10; ESPN's drive end yard line is in other units
    const fg = { id: 'f', team: CLE, isScore: true, displayResult: 'Field Goal', end: { yardLine: 90 },
      plays: [play('1', '5', 75, '5', 40), play('2', '5', 10, '5', 0, { scoring: 'field-goal', type: 'Field Goal Good' })] };
    // Ravens (away, attacking right) from their 25; picked off on a snap from the BAL 40 and returned for a Browns touchdown
    const pick = { id: 'p', team: BAL, isScore: true, displayResult: 'Interception Touchdown', end: { yardLine: 0 },
      plays: [play('3', '33', 75, '33', 60), play('4', '33', 60, '5', 0, { scoring: 'touchdown', type: 'Interception Return Touchdown' })] };
    return { fg: band(fg), pick: band(pick) };
  });
  expect(r.fg).toEqual([120, 390]); // the BAL 10 (x=120) to the CLE 25 (x=510)
  expect(r.pick).toEqual([210, 90]); // the BAL 25 (x=210) to the BAL 40 (x=300), not on to the wrong goal line
});

test('football field shows the receiving spot after a kickoff without live situation data', async ({ page }) => {
  const { header, drives } = require('./fixtures/nfl-live-summary.json');
  const openingDrive = drives.previous[0];
  const kickoff = { ...openingDrive, isScore: false, plays: [openingDrive.plays[0]] };
  const earlierDrive = drives.previous.find(d => d.result === 'PUNT');
  const [home, away] = header.competitions[0].competitors;
  const spots = await page.evaluate(({ kickoff, earlierDrive, home, away }) => {
    const spot = previous => {
      const g = { league: 'nfl', state: 'in', home, away, ac: '#203', hc: '#345', s: { drives: { previous } } };
      g.byId = id => [home, away].find(c => c.team.id === id);
      const el = document.createElement('div');
      el.innerHTML = nflField(g);
      return el.querySelector('.fbposs .fbword')?.textContent;
    };
    return [spot([kickoff]), spot([earlierDrive, kickoff])];
  }, { kickoff, earlierDrive, home, away });
  expect(spots).toEqual(['1st & 10 at DET 26', '1st & 10 at DET 26']);
});

test('football drive stars keep periods in surnames from ESPN', async ({ page }) => {
  const { drives } = require('./fixtures/nfl-live-summary.json');
  const drive = drives.previous.find(d => d.id === '4018730811');
  const stars = await page.evaluate(d => fbDriveStars(footballFromEspn({ drives:{ current:d } }).drives[0]), drive);
  expect(stars).toContain('A.St. Brown 2 catches, 46 yds');
});

test('football drive stars credit the gain before a receiver fumbles', async ({ page }) => {
  const { drives } = require('./fixtures/nfl-live-summary.json');
  const drive = drives.previous.find(d => d.id === '4018730812');
  const caughtFumble = drive.plays.find(p => p.type.text === 'Fumble Recovery (Opponent)');
  const results = await page.evaluate(({ drive, caughtFumble }) => {
    const loss = { ...caughtFumble, type: { text: 'Fumble Recovery (Own)' }, statYardage: -4,
      text: 'C.Williams pass short right to C.Loveland to DET 23 for -1 yard. FUMBLES, and recovers at DET 26.' };
    const noGain = { ...caughtFumble, statYardage: 15,
      text: 'C.Williams pass short right to C.Loveland for no gain. FUMBLES, RECOVERED by DET-M.Rodriguez for 15 yards.' };
    const stars = d => fbDriveStars(footballFromEspn({ drives:{ current:d } }).drives[0]);
    return { drive: stars(drive), catch: stars({ plays: [caughtFumble] }),
      loss: stars({ plays: [loss] }), noGain: stars({ plays: [noGain] }) };
  }, { drive, caughtFumble });
  expect(results.drive[0]).toBe('C.Williams 4/4, 40 yds');
  expect(results.catch).toEqual(['C.Williams 1/1, 5 yds', 'C.Loveland 1 catch, 5 yds']);
  expect(results.loss).toEqual(['C.Williams 1/1, -1 yds', 'C.Loveland 1 catch, -1 yds']);
  expect(results.noGain).toEqual(['C.Williams 1/1, 0 yds', 'C.Loveland 1 catch, 0 yds']);
});

test('game header: short conference names, stacked clock and period', async ({ page }) => {
  const r = await page.evaluate(() => ({
    groups: ['Atlantic Coast Conference', 'Southeastern Conference', 'Big Ten Conference', 'Mountain West Conference', 'Western Conference', 'Pacific Division', 'Metropolitan Division', 'National League West', 'NFC West'].map(shortGroup),
    clock: liveStatus('11:20 - 2nd'), clockTenths: liveStatus('0:04.2 - 4th'), other: liveStatus('Halftime'),
  }));
  expect(r.groups).toEqual(['ACC', 'SEC', 'Big Ten', 'MW', 'Western', 'Pacific', 'Metro', 'NL West', 'NFC West']);
  expect(r.clock).toBe('<div class="st status-live clockst">11:20</div><div class="per">2nd</div>');
  expect(r.clockTenths).toBe('<div class="st status-live clockst">0:04.2</div><div class="per">4th</div>');
  expect(r.other).toBe('<div class="st status-live">Halftime</div>');
});

test('line score shows every regulation period, blank until played', async ({ page }) => {
  const r = await page.evaluate(() => {
    const heads = (league, played, extra = 0) => {
      const side = abbr => ({ team: { abbreviation: abbr }, score: '3', linescores: Array.from({ length: played + extra }, () => ({ displayValue: '1' })) });
      const el = document.createElement('div');
      el.innerHTML = linescore({ league, state: 'in', s: { boxscore: { teams: [] } }, away: side('A'), home: side('H') });
      return [[...el.querySelectorAll('thead th')].map(t => t.textContent).join(' '), [...el.querySelectorAll('tbody tr')[0].querySelectorAll('td')].map(t => t.textContent).join(',')];
    };
    const out = { nfl: heads('nfl', 2), nba: heads('nba', 1), nhl: heads('nhl', 1), mlb: heads('mlb', 3), soccer: heads('usa.1', 1), nflOt: heads('nfl', 4, 1) };
    return out;
  });
  expect(r.nfl).toEqual([' 1 2 3 4 T', 'A,1,1,,,3']);
  expect(r.nba).toEqual([' 1 2 3 4 T', 'A,1,,,,3']);
  expect(r.nhl).toEqual([' 1 2 3 T', 'A,1,,,3']);
  expect(r.mlb[0]).toBe(' 1 2 3 4 5 6 7 8 9 R H E');
  expect(r.soccer).toEqual([' 1 2 T', 'A,1,,3']);
  expect(r.nflOt[0]).toBe(' 1 2 3 4 OT T');
});

test('insights in every sport: basketball, baseball and soccer, three at most', async ({ page }) => {
  const r = await page.evaluate(() => {
    const items = html => { const el = document.createElement('div'); el.innerHTML = html; return [...el.querySelectorAll('li')].map(li => li.textContent); };
    const team = (id, abbr, stats) => ({ team: { id, abbreviation: abbr }, statistics: Object.entries(stats).map(([name, displayValue]) => ({ name, displayValue: String(displayValue) })) });
    const log = st => ({ st, date: new Date() });
    // basketball: a season high, a triple-double, a cold night from three
    const nbaKeys = ['minutes', 'points', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'rebounds', 'assists', 'steals', 'blocks'];
    const nba = { league: 'nba', state: 'in', away: { team: { id: '9' } }, home: { team: { id: '10' } }, s: { boxscore: {
      players: [{ team: { id: '9', abbreviation: 'GS' }, statistics: [{ keys: nbaKeys, athletes: [
        { athlete: { id: 's1', displayName: 'Sharp Shooter' }, stats: ['36', '41', '7-12', '4', '3', '1', '0'] },
        { athlete: { id: 't1', displayName: 'Triple Guy' }, stats: ['35', '14', '0-2', '12', '11', '2', '0'] }] }] },
        { team: { id: '10', abbreviation: 'POR' }, statistics: [{ keys: nbaKeys, athletes: [] }] }],
      teams: [team('9', 'GS', { 'threePointFieldGoalsMade-threePointFieldGoalsAttempted': '12-30', totalTurnovers: 10, totalRebounds: 50 }),
              team('10', 'POR', { 'threePointFieldGoalsMade-threePointFieldGoalsAttempted': '5-24', totalTurnovers: 12, totalRebounds: 38 })] } } };
    nba.fbi = { logs: { s1: Array.from({ length: 10 }, (_, i) => log({ points: String(20 + i) })), t1: Array.from({ length: 10 }, () => log({ points: '15', totalRebounds: '8', assists: '7' })) } };
    const ball = items(ballInsights(nba)), ballIds = insightPlayers(nba);
    // baseball: a multi-homer game and a no-hit bid
    const mlb = { league: 'mlb', state: 'in', away: { team: { id: '1' } }, home: { team: { id: '2' } }, s: { boxscore: {
      players: [{ team: { id: '1', abbreviation: 'SF' }, statistics: [
        { type: 'batting', keys: ['hits-atBats', 'atBats', 'runs', 'hits', 'RBIs', 'homeRuns'], athletes: [{ athlete: { id: 'b1', displayName: 'Big Bopper' }, stats: ['2-3', '3', '2', '2', '3', '2'] }] },
        { type: 'pitching', keys: ['fullInnings.partInnings', 'hits', 'runs', 'earnedRuns', 'walks', 'strikeouts'], athletes: [{ athlete: { id: 'p1', displayName: 'Ace Arm' }, stats: ['6.0', '0', '0', '0', '2', '7'] }] }] },
      { team: { id: '2', abbreviation: 'LA' }, statistics: [
        { type: 'pitching', keys: ['fullInnings.partInnings', 'hits', 'runs', 'earnedRuns', 'walks', 'strikeouts'], athletes: [{ athlete: { id: 'p2', displayName: 'Unearned Guy' }, stats: ['7.0', '4', '2', '0', '1', '3'] }] }] }], teams: [] } } };
    mlb.fbi = { logs: { b1: [log({ homeRuns: '2' }), log({ homeRuns: '0' }), log({ homeRuns: '1' })] } };
    const base = items(baseInsights(mlb));
    // soccer: a brace and a lopsided shots-on-target count by the team that isn't ahead
    const mls = { league: 'usa.1', state: 'in', away: { team: { id: '191' }, score: '1' }, home: { team: { id: '5' }, score: '2' },
      byId: id => [mls.away, mls.home].find(c => c.team.id === String(id)),
      s: { keyEvents: [{ id: 'g1', type: { text: 'Goal' }, team: { id: '191' }, scoringPlay: true, text: 'Goal! Earthquakes 1, Union 0. Cristian Espinoza (San Jose Earthquakes) right footed shot.' },
                   { id: 'g2', type: { text: 'Goal' }, team: { id: '5' }, scoringPlay: true, text: 'Goal! Earthquakes 1, Union 1. Tai Baribo (Philadelphia Union) header.' },
                   { id: 'g3', type: { text: 'Goal' }, team: { id: '5' }, scoringPlay: true, text: 'Goal! Earthquakes 1, Union 2. Tai Baribo (Philadelphia Union) left footed shot.' }],
           boxscore: { teams: [team('191', 'SJ', { possessionPct: 66, shotsOnTarget: 9, saves: 1 }), team('5', 'PHI', { possessionPct: 34, shotsOnTarget: 3, saves: 7 })] } } };
    const soccer = items(soccerInsights(mls));
    return { ball, ballIds, base, soccer };
  });
  expect(r.ball).toHaveLength(3);
  expect(r.ball[0]).toBe('Triple Guy (GS) has a triple-double.');
  expect(r.ball).toContain('Sharp Shooter (GS) has 41 points, his most this season (previous best: 29).');
  expect(r.ball.join(' ')).toMatch(/dominating the glass|from three/); // one team item makes the top three
  expect(r.ballIds).toEqual(expect.arrayContaining(['s1', 't1']));
  expect(r.base[0]).toBe("Ace Arm (SF) hasn't allowed a hit through 6 innings.");
  expect(r.base).toContain('Big Bopper (SF) has 2 home runs, his 2nd multi-homer game this season.');
  expect(r.base.join(' ')).not.toContain('Unearned Guy');   // 7 innings, 2 unearned runs: not scoreless
  expect(r.soccer[0]).toBe('Tai Baribo has scored twice.');
  expect(r.soccer).toContain("SJ leads 9–3 in shots on target but isn't ahead.");
  expect(r.soccer.length).toBeLessThanOrEqual(3);
});

test('football insights compare players with their earlier games and cap at three', async ({ page }) => {
  const r = await page.evaluate(() => {
    const ath = (id, name) => ({ id, displayName: name });
    const team = (id, abbr, stats, players) => ({ team: { id, abbreviation: abbr }, statistics: players });
    const s = { boxscore: {
      teams: [
        { team: { id: '1', abbreviation: 'STAN' }, statistics: [{ name: 'turnovers', displayValue: '3' }, { name: 'thirdDownEff', displayValue: '1-8' }] },
        { team: { id: '2', abbreviation: 'SMU' }, statistics: [{ name: 'turnovers', displayValue: '0' }, { name: 'thirdDownEff', displayValue: '4-9' }] },
      ],
      players: [
        team('1', 'STAN', null, [
          { name: 'passing', keys: ['completions/passingAttempts', 'passingYards', 'yardsPerPassAttempt', 'passingTouchdowns', 'interceptions'],
            athletes: [{ athlete: ath('10', 'Davis Warren'), stats: ['18/28', '206', '7.4', '1', '2'] }] },
          { name: 'rushing', keys: ['rushingAttempts', 'rushingYards', 'yardsPerRushAttempt', 'rushingTouchdowns', 'longRushing'],
            athletes: [{ athlete: ath('11', 'Back One'), stats: ['20', '40', '2.0', '0', '9'] }] },
        ]),
        team('2', 'SMU', null, [
          { name: 'receiving', keys: ['receptions', 'receivingYards', 'yardsPerReception', 'receivingTouchdowns', 'longReception'],
            athletes: [{ athlete: ath('20', 'Wide Out'), stats: ['8', '150', '18.8', '1', '50'] }] },
          { name: 'interceptions', keys: ['interceptions', 'interceptionYards', 'interceptionTouchdowns'],
            athletes: [{ athlete: ath('21', 'Safety Guy'), stats: ['1', '12', '0'] }] },
        ]),
      ] } };
    const g = { league: 'college-football', state: 'in', s, away: { team: { id: '1' } }, home: { team: { id: '2' } } };
    const games = (n, st) => Array.from({ length: n }, (_, i) => ({ id: String(i), st: { ...st } }));
    const players = fbInsightPlayers(g).sort();
    g.fbi = { logs: {
      10: [...games(10, { interceptions: '0', passingTouchdowns: '1', passingYards: '220' }), { id: 'x', st: { interceptions: '3', passingTouchdowns: '1', passingYards: '220' } }],
      20: games(6, { receivingYards: '60', receivingTouchdowns: '0' }),
      21: games(6, { interceptions: '0' }),
    } };
    const el = document.createElement('div');
    el.innerHTML = fbInsights(g);
    return { players, items: [...el.querySelectorAll('li')].map(li => li.textContent), head: el.querySelector('h3')?.textContent };
  });
  expect(r.players).toEqual(['10', '11', '20', '21']);
  expect(r.head).toContain('In-game insights');
  expect(r.items).toHaveLength(3);
  expect(r.items).toContain('Davis Warren (STAN) has 2 interceptions in this game, after 3 in his previous 11 games.');
  expect(r.items).toContain('SMU is winning the turnover battle: 3 STAN turnovers to 0.');
  expect(r.items.join(' ')).not.toContain('Back One');
});

test('football play tags describe scores and takeaways', async ({ page }) => {
  const tags = await page.evaluate(() => {
    const g = { byId: id => ({ team: { abbreviation: { 24: 'STAN', 2567: 'SMU', 8: 'DET', 3: 'CHI' }[id] } }) };
    const tag = (type, text, statYardage, end) => {
      const el = document.createElement('div');
      el.innerHTML = fbPlayTag(g, footballPlay({ type: { text: type }, text, statYardage, end: { team: { id: end } } }));
      return el.textContent;
    };
    return [
      tag('Passing Touchdown', '(06:39) #8 D.Warren pass complete short right to #4 J.Onovughe caught at SMU05, for 49 yards to the SMU00 TOUCHDOWN', 49, 24),
      tag('Field Goal Good', 'J.Bates 51 yard field goal is GOOD, Center-H.Hatten', 51, 8),
      tag('Field Goal Missed', '(03:44) #97 B.Baird field goal attempt from 47 yards NO GOOD (H: #96 W.Olson)', 47, 24),
      tag('Pass Interception Return', '(04:41) #8 D.Warren pass intercepted by #52 J.Lang at STAN39 QB hurried by #28 B.Booker #52 J.Lang return 1 yard to the STAN38 (#62 J.Williams)', 1, 2567),
      tag('Interception', '(06:21) Shotgun #8 D.Warren pass intercepted by #8 M.Barnes Jr. at STAN47, End Of Play', 0, 2567),
      tag('Pass Interception Return', 'J.Goff pass deep left INTERCEPTED by J.Johnson at CHI 2. Touchback.', 0, 3),
      tag('Fumble Recovery (Opponent)', 'C.Williams sacked at CHI 30 for -8 yards. FUMBLES, RECOVERED by DET-A.Hutchinson at CHI 28. A.Hutchinson to CHI 10 for 18 yards.', 0, 8),
      tag('Interception Return Touchdown', 'J.Goff pass short left INTERCEPTED by T.Stevenson at DET 35. T.Stevenson for 35 yards, TOUCHDOWN.', 35, 3),
      tag('Pass Interception Return', 'J.Goff pass short left INTERCEPTED by J.Johnson at CHI 30. J.Johnson to CHI 28 for -2 yards (J.Goff).', -2, 3),
      tag('Rush', 'J.Gibbs left tackle for 4 yards', 4, 8),
    ];
  });
  expect(tags).toEqual(['Touchdown · 49-yd pass', 'FG · 51 yd', 'Missed FG · 47 yd', 'Interception at STAN 39 · 1-yd return',
    'Interception at STAN 47 · no return', 'Interception at CHI 2 · touchback', 'Fumble · DET recovers at CHI 28 · 18-yd return',
    'Touchdown · 35-yd INT return', 'Interception at CHI 30 · 2-yd loss on return', '']);
});

test('football drive headers carry the scoring play or takeaway detail', async ({ page }) => {
  const r = await page.evaluate(() => {
    const g = { byId: id => ({ team: { abbreviation: { 24: 'STAN', 2567: 'SMU' }[id] } }) };
    const play = (type, text, statYardage, end) => ({ type: { text: type }, text, statYardage, end: { team: { id: end } } });
    const result = d => fbDriveResult(g, footballFromEspn({ drives:{ current:d } }).drives[0]);
    return [
      result({ plays: [play('Rush', 'D.Green rush left for 9 yards', 9, 2567),
        play('Passing Touchdown', '(01:33) #7 K.Jennings pass complete short middle to #2 J.Hale caught at STAN03, for 13 yards to the STAN00 TOUCHDOWN', 13, 2567),
        play('Extra Point Good', 'B.Baird kick attempt good', 0, 2567)] }),
      result({ plays: [play('Fumble Recovery (Own)', 'M.Ford rush middle for 2 yards. FUMBLES, and recovers at STAN 30', 2, 24),
        play('Interception', '(06:21) Shotgun #8 D.Warren pass intercepted by #8 M.Barnes Jr. at STAN47, End Of Play', 0, 2567)] }),
      result({ plays: [{ ...play('Pass Reception', '(13:05) Shotgun #8 D.Warren pass complete short right to #0 C.High caught at SMU16, for 12 yards to the SMU00 QB hurried by #16 M.White TOUCHDOWN, clock 12:59, 1ST DOWN #8 D.Warren pass attempt failed PENALTY STAN Ineligible Downfield on Pass offsetting SMU Face Mask offsetting. NO PLAY #20 M.Ford rush attempt Successful', 12, 24), scoringPlay: true }] }),
      result({ plays: [{ ...play('Passing Touchdown', 'D.Warren pass complete to C.High for 12 yards TOUCHDOWN', 12, 24), scoringPlay: true },
        play('Two-Point Pass', 'D.Warren pass intercepted by M.Barnes Jr. at SMU02', 0, 2567)] }),
      result({ displayResult: 'Downs', end: { text: 'SMU 49' }, plays: [{ ...play('Rush', 'K.Raphael rush middle for 0 yards to the SMU49, TURNOVER ON DOWNS', 0, 24), start: { downDistanceText: '4th & 1 at SMU 49' } },
        { type: { text: 'Timeout' }, text: 'Timeout Stanford' }] }),
      result({ plays: [play('Fumble Recovery (Own)', 'M.Ford rush middle for 2 yards. FUMBLES, and recovers at STAN 30', 2, 24), play('Punt', 'R.Smith punts 40 yards', 40, 24)] }),
    ];
  });
  expect(r).toEqual(['Touchdown · 13-yd pass', 'Interception at STAN 47 · no return', 'Touchdown · 12-yd pass', 'Touchdown · 12-yd pass', 'Downs at SMU 49 · 4th & 1', '']);
});

test('football punt drive headings show the spot of the punt snap', async ({ page }) => {
  const { drives } = require('./fixtures/nfl-live-summary.json');
  const drive = drives.previous.find(d => d.id === '4018730813');
  const result = await page.evaluate(d => {
    const punt = d.plays.find(p => p.type.text === 'Punt');
    const puntReturn = { ...punt, id:'punt-return', type: { text: 'Punt Return' }, start: { downDistanceText: '4th & 6 at 50' } };
    const nullified = { ...punt, id:'nullified', start: { possessionText: 'DET 25' }, text: `${punt.text} No Play.` };
    const missingSpot = { ...punt, id:'punt-missing', start: {} };
    const previous = [
      { ...d, plays: [...d.plays, nullified] },
      { ...d, id: 'midfield', end: undefined, plays: [puntReturn] },
      { ...d, id: 'drive-end', plays: [missingSpot] },
      { ...d, id: 'missing-spot', end: undefined, plays: [{ ...missingSpot, id:'punt-without-drive-end' }] },
    ];
    const el = document.createElement('div');
    el.innerHTML = renderPlays({ league: 'nfl', state: 'post', s: { drives: { previous } }, byId: () => null });
    return [...el.querySelectorAll('summary .res')].map(x => x.textContent);
  }, drive);
  expect(result).toEqual(['Punt from DET 20', 'Punt from 50', 'Punt from DET 20', 'Punt']);
});

test('timeouts left: basketball and hockey from the plays, football from the live situation', async ({ page }) => {
  const r = await page.evaluate(() => {
    const to = (team, period) => ({ type: { text: 'Full Timeout' }, team: { id: team }, period: { number: period } });
    const home = { homeAway: 'home', team: { id: 'H' } }, away = { homeAway: 'away', team: { id: 'A' } };
    const g = (league, period, plays) => ({ league, state: 'in', comp: { status: { period } }, s: { plays } });
    const nbaPlays = [to('H', 1), to('H', 2), to('H', 4), to('H', 4), to('H', 4), to('A', 1)];
    const out = {
      nbaQ3: timeoutsLeft(g('nba', 3, nbaPlays.slice(0, 2)), home),
      nbaQ4: timeoutsLeft(g('nba', 4, nbaPlays), home),
      nbaAway: timeoutsLeft(g('nba', 4, nbaPlays), away),
      nbaOT: timeoutsLeft(g('nba', 5, [...nbaPlays, to('H', 5)]), home),
      wnba: timeoutsLeft(g('wnba', 2, [to('H', 1)]), home),
      nhlUsed: timeoutsLeft(g('nhl', 3, [{ type: { text: 'Stoppage' }, text: 'Timeout - Home' }]), home),
      nhlLeft: timeoutsLeft(g('nhl', 3, [{ type: { text: 'Stoppage' }, text: 'Timeout - Home' }]), away),
      nhlVisitor: timeoutsLeft(g('nhl', 3, [{ type: { text: 'Stoppage' }, text: 'Timeout - Visitor' }]), away),
      nfl: timeoutsLeft({ ...g('nfl', 2, []), sit: { homeTimeouts: 1, awayTimeouts: 3 } }, home),
      mlb: timeoutsLeft(g('mlb', 5, []), home),
      final: timeoutsLeft({ league: 'nba', state: 'post', comp: { status: {} }, s: { plays: [] } }, home),
      mid: tolMid({ ...g('nba', 4, nbaPlays), away: { ...away, team: { id: 'A', abbreviation: 'AW' } }, home: { ...home, team: { id: 'H', abbreviation: 'HM' } } }),
    };
    return out;
  });
  expect(r.nbaQ3).toEqual({ left: 5, max: 7 });
  expect(r.nbaQ4).toEqual({ left: 1, max: 7 }); // 5 used in all, 3 of them in the 4th: at most 4 in the 4th
  expect(r.nbaAway).toEqual({ left: 4, max: 7 }); // 6 left in all, but only 4 can be used in the 4th
  expect(r.nbaOT).toEqual({ left: 1, max: 2 });
  expect(r.wnba).toEqual({ left: 4, max: 5 });
  expect(r.nhlUsed).toEqual({ left: 0, max: 1 });
  expect(r.nhlLeft).toEqual({ left: 1, max: 1 });
  expect(r.nhlVisitor).toEqual({ left: 0, max: 1 });
  expect(r.nfl).toEqual({ left: 1, max: 3 });
  expect(r.mlb).toBeNull();
  expect(r.final).toBeNull();
  expect(r.mid).toContain('Timeouts left: AW 4 of 7, HM 1 of 7');
  expect(r.mid.replace(/<[^>]+>/g, '')).toBe('4TOL1'); // away on the left, home on the right, like the teams
});

test('NHL expected goals and high-danger chances', async ({ page }) => {
  const r = await page.evaluate(() => {
    const away = { homeAway: 'away', score: '1', team: { id: '18', abbreviation: 'SJ' } }, home = { homeAway: 'home', score: '2', team: { id: '17', abbreviation: 'COL' } };
    const shot = (type, team, period, x, y, text = 'Wrist Shot saved', extra = {}) => ({ type: { text: type }, team: { id: team }, period: { number: period }, clock: { displayValue: '5:00' }, coordinate: { x, y }, text, ...extra });
    const plays = [
      // SJ attacks the right-hand net (x > 0) in the 1st and the left-hand one in the 2nd
      shot('Shot', '18', 1, 79, 0), shot('Shot', '18', 1, 50, 20), shot('Missed', '18', 1, 85, -3, 'Tip-In Wide Left'),
      shot('Goal', '18', 2, -80, 2, 'Goal (3) Wrist Shot'), shot('Shot', '18', 2, -45, -25, 'Slap Shot saved'),
      shot('Blocked', '17', 2, -60, 5, 'shot blocked by COL'), // ESPN credits the block to COL: an SJ attempt with no xG
      shot('Goal', '17', 1, -75, 1, 'Goal (5) Wrist Shot'), shot('Shot', '17', 1, -30, 10),
      shot('Goal', '17', 3, -10, 0, 'Goal (6) Wrist Shot', { strength: { text: 'Empty Net' } }), // not counted in xG
      shot('Goal', '17', 3, -80, 0, 'Goal (7) Wrist Shot', { strength: { abbreviation: 'empty-net' } }), // nor this one
    ];
    const g = { league: 'nhl', state: 'in', away, home, ac: '#006d75', hc: '#6f263d', byId: id => [away, home].find(c => c.team.id === String(id)), comp: { status: { period: 3 } }, s: { plays } };
    const ch = nhlChances(g);
    const box = document.createElement('div'); box.innerHTML = nhlChancesBox(g);
    const f = v => +v.toFixed(3);
    return {
      slot: f(nhlXgOf(10, 0)), point: f(nhlXgOf(60, 20)), tipVsWrist: nhlXgOf(5, 0, { tip: true }) < nhlXgOf(5, 0),
      sj: { att: ch.by['18'].att, shots: ch.by['18'].shots, hd: ch.by['18'].hd, xg: f(ch.by['18'].xg) },
      col: { att: ch.by['17'].att, shots: ch.by['17'].shots, hd: ch.by['17'].hd },
      goalHd: ch.shot.get('3').hd, rows: [...box.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.textContent)),
    };
  });
  expect(r.slot).toBeGreaterThan(0.2); expect(r.slot).toBeLessThan(0.35); // a shot from 10 feet, straight on
  expect(r.point).toBeLessThan(0.03);                                     // a point shot
  expect(r.tipVsWrist).toBe(true);
  expect(r.sj).toEqual({ att: 6, shots: 5, hd: 3, xg: r.sj.xg });          // the block is an attempt without a shot location
  expect(r.sj.xg).toBeGreaterThan(0.3);
  expect(r.col).toEqual({ att: 4, shots: 2, hd: 1 });                       // the empty-net goals are attempts but not chances
  expect(r.goalHd).toBe(true);                                             // 9 feet out in the 2nd, toward the other net
  expect(r.rows.map(x => [x[0], x[1], x[3], x[4]])).toEqual([['SJ', '1', '3', '6'], ['COL', '2', '1', '4']]);
});

test('NHL goalies against expected, even-strength share adjusted for score, and faceoff zones', async ({ page }) => {
  const r = await page.evaluate(() => {
    const away = { homeAway: 'away', score: '1', team: { id: '18', abbreviation: 'SJ' } }, home = { homeAway: 'home', score: '2', team: { id: '17', abbreviation: 'COL' } };
    const ev = { abbreviation: 'even-strength' };
    let n = 0;
    const play = (type, team, x, y, extra = {}) => ({ id: String(++n), type: { text: type }, team: { id: team }, period: { number: 1 }, clock: { displayValue: `${n}:00` }, coordinate: { x, y }, strength: ev, text: type, ...extra });
    const saver = (id, name) => ({ type: 'saver', athlete: { id, displayName: name } });
    const plays = [
      { id: String(++n), type: { text: 'Period Start' }, period: { number: 1 }, clock: { displayValue: '0:00' } },
      play('Face Off', '18', 0, 0),                                                         // after the period start: center ice
      play('Shot', '18', 80, 5, { participants: [{ type: 'shooter' }, saver('g17', 'Wedge Goalie')] }), // SJ attacks +x
      play('Stoppage', '', 0, 0, { coordinate: null, text: 'Goalie Stopped' }),
      play('Face Off', '17', 0, 0, { coordinate: null }),                                    // where the save was: SJ's offensive zone
      play('Shot', '17', -70, 0, { participants: [{ type: 'shooter' }, saver('g18', 'Ned Goalie')] }),
      play('Goal', '17', -82, 0, { participants: [{ type: 'scorer' }] }),                    // goes to the goalie last in net: Ned
      play('Face Off', '18', 0, 0, { coordinate: null }),                                    // after a goal: center ice
      play('Hit', '17', 40, 10),
      play('Interference', '17', 40, 10, { type: { text: 'Interference', penaltyMinutes: '2' } }),
      play('Face Off', '18', 0, 0, { coordinate: null }),                                    // after a COL penalty: in COL's end
      play('Missed', '18', 60, 20, { strength: { abbreviation: 'power-play' }, participants: [{ type: 'shooter' }, { athlete: { id: 'g17', displayName: 'Wedge Goalie' } }] }),
      play('Stoppage', '', 30, 30, { text: 'Off-side' }),
      play('Face Off', '18', 0, 0, { coordinate: null }),                                    // offside: neutral zone, even past the blue line
      play('Icing', '', -10, 20, { text: '' }),
      play('Face Off', '18', 0, 0, { coordinate: null }),                                    // SJ iced it from its own half: SJ's end
      play('Stoppage', '', -80, 3, { text: 'Goalie Stopped' }), play('TV Timeout', '', 0, -39, { text: '' }),
      play('Face Off', '18', 0, 0, { coordinate: null }),                                    // the TV timeout's spot doesn't count
    ];
    const g = { league: 'nhl', state: 'in', away, home, byId: id => [away, home].find(c => c.team.id === String(id)), comp: { status: { period: 1 } }, s: { plays, boxscore: { players: [] } } };
    const ch = nhlChances(g), zones = nhlFaceoffZones(g);
    const gk = Object.fromEntries(ch.goalies.map(x => [x.name, { ga: x.ga, faced: x.faced }]));
    return {
      weights: [NHL_SCORE_WEIGHT(0), +NHL_SCORE_WEIGHT(1).toFixed(3), +NHL_SCORE_WEIGHT(-1).toFixed(3), +NHL_SCORE_WEIGHT(5).toFixed(3)],
      gk, zones: [...zones.values()],
      evSJ: [ch.by['18'].evAtt, +ch.by['18'].evAdj.toFixed(3)], evCOL: [ch.by['17'].evAtt, +ch.by['17'].evAdj.toFixed(3)],
    };
  });
  expect(r.weights).toEqual([1, 1.087, 0.926, 1.22]); // leading by one counts a bit more, trailing a bit less; capped at three
  expect(r.gk).toEqual({ 'Wedge Goalie': { ga: 0, faced: 2 }, 'Ned Goalie': { ga: 1, faced: 2 } });
  expect(r.zones).toEqual(['nz', '17', 'nz', '17', 'nz', '18', '18']); // '17': the faceoff was in COL's end
  expect(r.evSJ).toEqual([1, 1]);                    // the power-play miss isn't even strength
  expect(r.evCOL).toEqual([2, 2]);                   // both before COL led
});

test('NHL goalies: a relief goalie charged with a goal before his first save; one team\'s direction gives the other\'s', async ({ page }) => {
  const r = await page.evaluate(() => {
    const away = { homeAway: 'away', score: '0', team: { id: '18', abbreviation: 'SJ' } }, home = { homeAway: 'home', score: '1', team: { id: '17', abbreviation: 'COL' } };
    const play = (id, type, team, x, extra = {}) => ({ id, type: { text: type }, team: { id: team }, period: { number: 1 }, clock: { displayValue: '5:00' }, coordinate: { x, y: 0 }, strength: { abbreviation: 'even-strength' }, text: type, ...extra });
    const save = (id, name) => ({ participants: [{ type: 'shooter' }, { type: 'saver', athlete: { id, displayName: name } }] });
    const plays = [
      play('0', 'Face Off', '18', 0, { coordinate: null }),        // the opening faceoff, at center
      play('1', 'Shot', '17', -70, save('start', 'Starter')),     // COL shoots at SJ's starter
      play('2', 'Goal', '17', -80, { participants: [{ type: 'scorer' }] }), // the relief goalie was already in
      play('2f', 'Face Off', '18', 0, { coordinate: null }),       // after the goal, at center
      play('3', 'Shot', '17', -70, save('relief', 'Reliever')),
      play('4', 'Stoppage', '', 80, { text: 'Puck in Netting' }),
      play('5', 'Face Off', '18', 0, { coordinate: null }),        // at x = +80: COL's end, though COL attacks −x and SJ hasn't shot
    ];
    const g = { league: 'nhl', state: 'in', away, home, byId: id => [away, home].find(c => c.team.id === String(id)), comp: { status: { period: 1 } }, s: { plays, boxscore: { players: [] } } };
    g.nx = { players: {}, roster: { 18: [{ playerId: 'relief', displayName: 'Reliever', position: { $ref: 'x/positions/5' } }, { playerId: 'start', displayName: 'Starter', position: { $ref: 'x/positions/5' } }], 17: [] },
      lines: { samples: [], seen: {}, goals: { 2: { team: '17', on: { 18: ['relief', 'a1'], 17: ['c1'] } } } } };
    const ch = nhlChances(g), zones = [...nhlFaceoffZones(g).values()];
    return { gk: Object.fromEntries(ch.goalies.map(x => [x.id, x.ga])), zones };
  });
  expect(r.gk).toEqual({ start: 0, relief: 1 });
  expect(r.zones).toEqual(['nz', 'nz', '17']);
});

test('hockey shots: SOG counter in the header, period rows in Team Stats, SOG under the last play only for shots', async ({ page }) => {
  const r = await page.evaluate(() => {
    const play = (id, type, team, period, extra = {}) => ({ id, type:{ text:type }, team:{ id:team }, period:{ number:period }, text:`${type} play`, clock:{ displayValue:'5:00' }, ...extra });
    const side = (id, abbr) => ({ team:{ id, abbreviation:abbr }, linescores:[{ value:0 }, { value:0 }] });
    const stats = (shots, pim) => [{ name:'shotsTotal', label:'Shots', displayValue:String(shots) }, { name:'penaltyMinutes', label:'PIM', displayValue:String(pim) }];
    const away = side('A', 'SJ'), home = side('H', 'NJ');
    const plays = [play('1', 'Shot', 'A', 1), play('2', 'Shot', 'H', 1), play('3', 'Goal', 'H', 1), play('4', 'Shot', 'A', 2)];
    const g = { league:'nhl', state:'in', comp:{ status:{ period:2 } }, away, home, ac:'#000', hc:'#fff', byId:id => [away, home].find(c => c.team.id === id),
      s:{ plays, boxscore:{ teams:[{ team:away.team, statistics:stats(2, 4) }, { team:home.team, statistics:stats(2, 0) }], players:[] } } };
    const html = f => { const el = document.createElement('div'); el.innerHTML = f; return el; };
    const sog = html(sogMid(g)).textContent;
    const team = html(renderTeamStats(g));
    const labels = [...team.querySelectorAll('.lbl')].map(x => x.textContent);
    const subs = [...team.querySelectorAll('.lbl.sub')].map(x => x.previousElementSibling.textContent + ' ' + x.textContent + ' ' + x.nextElementSibling.textContent);
    const last = p => { g.s.plays = [...plays, p]; return html(nhlLive(g)).querySelector('.small')?.textContent || ''; };
    const out = { sog, labels, subs, afterShot:last(play('5', 'Shot', 'A', 2)), afterPenalty:last(play('6', 'Penalty', 'A', 2, { type:{ text:'Penalty', penaltyMinutes:2 } })),
      afterHit:last(play('7', 'Hit', 'A', 2)), pre:sogMid({ ...g, state:'pre' }) };
    return out;
  });
  expect(r.sog).toBe('2SOG2');
  expect(r.labels).toEqual(['Shots', 'Shots, 1st period', 'Shots, 2nd period', 'PIM']); // no row for the 3rd until it's played
  expect(r.subs).toEqual(['1 Shots, 1st period 2', '1 Shots, 2nd period 0']);
  expect(r.afterShot).toMatch(/^SOG /);
  expect(r.afterPenalty).toMatch(/^PIM /);   // a penalty shows PIM, not SOG
  expect(r.afterPenalty).not.toContain('SOG');
  expect(r.afterHit).toBe('');               // no team hits stat here: nothing, and no SOG
  expect(r.pre).toBe('');
});

test('game page: Pregame tab during and after games', async ({ page }) => {
  const r = await page.evaluate(() => ({
    pre: tabList({ league: 'nhl', state: 'pre' }).map(t => t.label),
    live: tabList({ league: 'nhl', state: 'in' }).map(t => t.label),
    post: tabList({ league: 'nba', state: 'post' }).map(t => t.label),
  }));
  expect(r.pre).toEqual(['Preview']);
  expect(r.live).toEqual(['Gamecast', 'Box Score', 'Team Stats', 'Play-by-Play', 'Pregame']);
  expect(r.post).toEqual(['Box Score', 'Team Stats', 'Summary', 'Play-by-Play', 'Pregame']);
});

test('win probability: a play ESPN logged late doesn\'t split a period in two', async ({ page }) => {
  const r = await page.evaluate(() => {
    const plays = [], wp = [];
    const add = (id, per) => { plays.push({ id, period: { number: per } }); wp.push({ playId: id, homeWinPercentage: .5 }); };
    for (let i = 0; i < 10; i++) add(`a${i}`, 1);
    for (let i = 0; i < 5; i++) add(`b${i}`, 2);
    add('late', 1);                                  // a 1st-quarter turnover logged among 2nd-quarter plays
    for (let i = 0; i < 5; i++) add(`c${i}`, 2);
    add('blip', 4);                                  // and a one-point jump ahead
    for (let i = 0; i < 5; i++) add(`d${i}`, 2);
    for (let i = 0; i < 6; i++) add(`e${i}`, 3);
    const g = { league: 'nba', hc: '#000', ac: '#fff', home: { team: { abbreviation: 'CLE' } }, away: { team: { abbreviation: 'MIA' } }, s: { winprobability: wp, plays } };
    const el = document.createElement('div'); el.innerHTML = winProb(g);
    return { labels: [...el.querySelectorAll('.wpper span')].map(x => x.textContent), dividers: el.querySelectorAll('svg line').length - 1 };
  });
  expect(r.labels).toEqual(['Q1', 'Q2', 'Q3']);
  expect(r.dividers).toBe(2);
});

test('box score labels stay small on phones: no iOS text autosizing, small did-not-play reasons', async ({ page }) => {
  const r = await page.evaluate(() => {
    const css = [...document.styleSheets].flatMap(sh => [...sh.cssRules]).map(x => x.cssText).join('\n');
    const el = document.createElement('table'); el.innerHTML = '<tr class="divider"><td>Starters</td></tr><tr><td><span class="dnp">Coach\'s decision</span></td></tr>';
    document.body.append(el);
    const out = { adjust: /html\s*\{[^}]*text-size-adjust:\s*100%/.test(css), divider: getComputedStyle(el.querySelector('.divider td')).fontSize, dnp: getComputedStyle(el.querySelector('.dnp')).fontSize };
    el.remove(); return out;
  });
  expect(r).toEqual({ adjust: true, divider: '11px', dnp: '11px' });
});

test('football timeouts show the team that called them, not the team with the ball', async ({ page }) => {
  const r = await page.evaluate(() => {
    const sea = { team: { id: '26', abbreviation: 'SEA', logo: 'https://a.espncdn.com/sea.png' } };
    const sf = { team: { id: '25', abbreviation: 'SF', logo: 'https://a.espncdn.com/sf.png' } };
    const g = { league: 'nfl', away: sea, home: sf, byId: id => [sea, sf].find(c => c.team.id === String(id)) };
    const row = (text, type = 'Timeout') => { const el = document.createElement('ul');
      el.innerHTML = footballPlayRow(g, footballPlay({ id:text, type:{ text:type }, text,
        start:{ team:{ id:'25' }, downDistanceText:'3rd & 9 at SF 22' } }));
      const li = el.firstElementChild; return [li.querySelector('.dd b')?.textContent || '', li.querySelector('img')?.getAttribute('src') || ''].join(' '); };
    return { sea: row('Timeout #2 by SEA at 01:10.'), sf: row('Timeout #2 by SF at 01:14.'), official: row('Official Timeout at 10:39.', 'Official Timeout') };
  });
  expect(r).toEqual({ sea: 'SEA https://a.espncdn.com/sea.png', sf: 'SF https://a.espncdn.com/sf.png', official: ' ' });
});

test('NHL games milestones: scratched players say so, and one game short says the milestone is next game', async ({ page }) => {
  const r = await page.evaluate(() => {
    const p = (id, name, games) => ({ id, name, pos:'C', vals:{ games:{ value:20 } } });
    const nx = { playersDone:true, players:{ '18':{ team:[p('1', 'Marchment'), p('2', 'Toffoli'), p('3', 'Dickinson'), p('4', 'Hurt Guy')] } },
        career:{ '1':{ games:399 }, '2':{ games:998 }, '3':{ games:99 }, '4':{ games:199 } },
        roster:{ '18':[{ playerId:'3', scratched:true }] } };
    const box = ids => ({ players:[{ team:{ id:'18' }, statistics:[{ name:'forwards', keys:['goals', 'assists', 'timeOnIce'],
      athletes:ids.map(id => ({ athlete:{ id }, stats:['0', '0', '5:00'] })) }] }] });
    const g = { league:'nhl', state:'in', home:{ team:{ id:'18', abbreviation:'SJ' } }, away:{ team:{ id:'1', abbreviation:'NJ' } }, nx,
      s:{ boxscore:box(['1', '2']), injuries:[{ team:{ id:'18' }, injuries:[{ athlete:{ id:'4' } }] }] } };
    const lines = Object.fromEntries(nhlMilestoneList(g).map(m => [m.name, `${m.now ? '[Tonight] ' : ''}${m.text}`]));
    return lines;
  });
  expect(r).toEqual({
    Marchment:'[Tonight] Playing his 400th career game tonight',
    Toffoli:'Playing his 999th career game tonight · 1000th is his next game',
    Dickinson:'Scratched tonight · 1 game from 100 career games',
    'Hurt Guy':'Out tonight · 1 game from 200 career games',
  });
});

test('a team timeout in the header names the team that called it', async ({ page }) => {
  const r = await page.evaluate(() => {
    const away = { team:{ id:'18', abbreviation:'SJ' } }, home = { team:{ id:'1', abbreviation:'NJ' } };
    const g = league => ({ league, away, home, byId:id => [away, home].find(c => c.team.id === String(id)) });
    const caller = (league, play) => hockeyTimeoutCaller(g(league), play)?.team?.abbreviation || null;
    const now = Date.now();
    const nhlGame = { ...g('nhl'), state:'in', st:{ name:'STATUS_IN_PROGRESS' }, comp:{ status:{ period:2, displayClock:'6:04' } },
      s:{ plays:[{ id:'9', type:{ text:'Stoppage' }, text:'Timeout - Home', period:{ number:2 }, clock:{ displayValue:'13:56' }, wallclock:new Date(now - 5000).toISOString() }] } };
    return {
      nhlHome:caller('nhl', { type:{ text:'Stoppage' }, text:'Timeout - Home' }),
      nhlAway:caller('nhl', { type:{ text:'Stoppage' }, text:'Timeout - Away' }),
      nhlTv:caller('nhl', { type:{ text:'Stoppage' }, text:'TV Timeout' }),
      nfl:fbTimeoutTeam(g('nfl'), footballPlay({ type:{ text:'Timeout' }, text:'Timeout #2 by SJ at 01:10.' }))?.team.abbreviation,
      nba:caller('nba', { type:{ text:'Full Timeout' }, text:'Devils Full timeout', team:{ id:'1' } }),
      nbaOfficial:caller('nba', { type:{ text:'Official Timeout' }, text:'Official timeout', team:{ id:'1' } }),
      header:breakInfo(nhlGame)?.kind,
    };
  });
  expect(r).toEqual({ nhlHome:'NJ', nhlAway:'SJ', nhlTv:null, nfl:'SJ', nba:'NJ', nbaOfficial:null, header:'NJ timeout' });
});

test('soccer plays: the full commentary feed, merged with keyEvents for goals and kickoff/halftime', async ({ page }) => {
  const r = await page.evaluate(() => {
    const t0 = Date.parse('2026-12-03T03:15:00Z'), at = min => new Date(t0 + min * 60e3).toISOString();
    const HOU = { id:'6077', displayName:'Houston Dynamo FC', abbreviation:'HOU' }, SJ = { id:'191', displayName:'San Jose Earthquakes', abbreviation:'SJ' };
    const key = (id, type, min, extra = {}) => ({ id, type:{ text:type }, clock:{ value:min * 60, displayValue:`${min}'` }, period:{ number:min > 45 ? 2 : 1 }, wallclock:at(min), ...extra });
    const com = (seq, id, type, min, team, text, wall = at(min)) => ({ sequence:seq, time:{ value:min * 60, displayValue:`${min}'` }, text,
      play:{ id, type:{ text:type }, text, clock:{ value:min * 60, displayValue:`${min}'` }, period:{ number:min > 45 ? 2 : 1 }, team:{ displayName:team.displayName }, wallclock:wall } });
    const s = { header:{ competitions:[{ competitors:[{ team:HOU }, { team:SJ }] }] },
      keyEvents:[key('k0', 'Kickoff', 0), key('g1', 'Goal', 13, { team:HOU, scoringPlay:true, text:'Goal! Houston 1, San Jose 0.' }),
        key('d1', 'Start Delay', 20), key('h1', 'Halftime', 45, { wallclock:at(49) })],
      commentary:[
        { sequence:0, time:{ value:0, displayValue:'' }, text:'Lineups are announced.' },
        com(1, 'c1', 'Shot On Target', 10, SJ, 'Attempt saved.'),
        // ESPN's shape: each entry has its own text, the play's text is the same (the free-kick line) in both
        { ...com(2, 'c2', 'Foul', 12, HOU, 'Foul by Herrera (Houston Dynamo FC).'), play:com(2, 'c2', 'Foul', 12, HOU, 'Bouda (San Jose Earthquakes) wins a free kick on the left wing.').play },
        com(3, 'c2', 'Foul', 12, HOU, 'Bouda (San Jose Earthquakes) wins a free kick on the left wing.'),
        com(3, 'g1', 'Goal', 13, HOU, 'Goal! Houston 1, San Jose 0.'),
        com(4, 'g1', 'Goal', 13, HOU, 'Goal! Houston 1, San Jose 0. (corrected)'),
        com(5, 'd2', 'Start Delay', 20, HOU, 'Delay.'),
        com(6, 'c3', 'Yellow Card', 45, SJ, 'Booked.', at(47)),  // stoppage time: after 45' on the clock, before halftime
      ] };
    const m = soccerFromEspn(s), abbr = id => [HOU, SJ].find(t => t.id === id)?.abbreviation;
    const list = m.plays.map(p => `${p.id}:${abbr(p.teamId) || '-'}${p.scoring ? ':goal' : ''}`);
    const corrected = m.plays.find(p => p.id === 'g1').text;
    const foul = m.plays.find(p => p.id === 'c2').text;
    // commentary behind: a second goal only in keyEvents still shows; the same card under another id doesn't double up
    const behind = { ...s, keyEvents:[...s.keyEvents, key('g2', 'Goal', 52, { team:SJ, scoringPlay:true }), key('y9', 'Yellow Card', 45, { team:SJ, wallclock:at(47) })] };
    const behindList = soccerFromEspn(behind).plays.map(p => `${p.id}${p.scoring ? ':goal' : ''}`);
    const keyOnly = soccerFromEspn({ header:s.header, keyEvents:s.keyEvents });
    // the tab: key events by default, All shows everything
    const g = { league:'usa.1', state:'post', away:{ team:HOU }, home:{ team:SJ }, byId:id => [{ team:HOU }, { team:SJ }].find(c => c.team.id === String(id)), s };
    const rows = soccerShow => { const el = document.createElement('div'); el.innerHTML = renderPlays({ ...g, ui:{ ...NO_UI, soccerShow } }); return { chips:[...el.querySelectorAll('[data-soccer-show]')].map(b => `${b.textContent}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`), n:el.querySelectorAll('.plays li').length }; };
    const keyView = rows('key'), allView = rows('all');
    return { list, corrected, foul, behindList, keyOnly:keyOnly.plays.map(p => p.id), keyView, allView };
  });
  // in time order; delays and the line-up note left out; the repeated goal once, with keyEvents' team and scoring flag
  expect(r.list).toEqual(['k0:-', 'c1:SJ', 'c2:HOU', 'g1:HOU:goal', 'c3:SJ', 'h1:-']);
  expect(r.corrected).toContain('(corrected)');
  // a foul's two lines, one row, the foul first
  expect(r.foul).toBe('Foul by Herrera (Houston Dynamo FC). Bouda (San Jose Earthquakes) wins a free kick on the left wing.');
  expect(r.keyOnly).toEqual(['k0', 'g1', 'h1']); // before commentary, keyEvents alone
  expect(r.behindList).toEqual(['k0', 'c1', 'c2', 'g1:goal', 'c3', 'h1', 'g2:goal']);
  expect(r.keyView).toEqual({ chips:['Key events*', 'All'], n:4 }); // kickoff, goal, card, halftime
  expect(r.allView).toEqual({ chips:['Key events', 'All*'], n:6 });
});

test('player names link to player pages wherever they appear', async ({ page }) => {
  const r = await page.evaluate(() => {
    const data = { boxscore:{ players:[{ statistics:[{ athletes:[
      { athlete:{ id:'1', displayName:'Christian McCaffrey', shortName:'C. McCaffrey' } },
      { athlete:{ id:'2', displayName:'John Smith', shortName:'J. Smith', jersey:'21' } },
      { athlete:{ id:'3', displayName:'Jane Smith', shortName:'J. Smith', jersey:'22' } },           // same short name: not linked by it
      { athlete:{ id:'4', displayName:'Artur', shortName:'Artur' } },                   // a one-word name
      { athlete:{ id:'5', displayName:'Felipe', shortName:'Felipe' } },                 // one word that's in a longer name below
      { athlete:{ id:'6', displayName:'Felipe Andrade', shortName:'F. Andrade' } }] }] }] },
      rows:[{ id:'7', name:'Brock Purdy', pos:'QB' }, { id:'8', name:'Smith', pos:'WR' }],  // stat-table rows; a lone surname never
      team:{ id:'99', displayName:'San Francisco 49ers', abbreviation:'SF' } };
    const index = playerNameIndex(data);
    const el = document.createElement('div');
    el.innerHTML = `<p>(Shotgun) B.Purdy pass to C.McCaffrey for 12 yards. J. Smith tackled. Artur header. Felipe Andrade wins a free kick.</p>
      <a href="#/news">Christian McCaffrey news</a><p>Brock Purdy and <a class="plink" href="#/p/nfl/1">Christian McCaffrey</a></p><svg><text>John Smith</text></svg>`;
    linkPlayerNames(el, 'nfl', index);
    const links = [...el.querySelectorAll('a.plink')].map(a => `${a.textContent}>${a.getAttribute('href').split('/').pop()}`);
    return { links, nested:el.querySelectorAll('a a').length, svg:el.querySelector('svg a') ? 'linked' : 'plain', team:index.has('San Francisco 49ers'), smith:index.has('Smith') };
  });
  expect(r.links).toEqual(['C.McCaffrey>1', 'Artur>4', 'Felipe Andrade>6', 'Brock Purdy>7', 'Christian McCaffrey>1']);
  expect(r).toMatchObject({ nested:0, svg:'plain', team:false, smith:false });
});

test('local bias: on by default, saved per region, and it gates every bias', async ({ page }) => {
  const r = await page.evaluate(() => {
    const mine = TEAMS.find(t => t.league === 'nfl') || TEAMS[0];
    const team = (id, name) => ({ team: { id, displayName: name, shortDisplayName: name } });
    const lead = id => ({ team: { id }, leaders: [{ displayName: 'Passing Yards', leaders: [{ athlete: { displayName: 'X' }, displayValue: '1' }] }] });
    const order = () => { const el = document.createElement('div');
      el.innerHTML = leaders({ league: mine.league, away: team('9991', 'Visitors'), home: team(mine.id, 'Mine'), s: { leaders: [lead('9991'), lead(mine.id)] } });
      return [...el.querySelectorAll('.teamhead')].map(x => x.textContent.trim()); };
    const out = { start: localBias, checked: document.getElementById('bias').checked, on: { order: order(), mine: isMine(mine.league, mine.id) } };
    setLocalBias(false);
    out.off = { order: order(), mine: isMine(mine.league, mine.id), local: isLocal(mine.league, mine.id), stored: localStorage.getItem(`localBias:${VIEW_KEY}`),
      checked: document.getElementById('bias').checked };
    setLocalBias(true);
    return out;
  });
  expect(r.start).toBe(true);
  expect(r.checked).toBe(true);
  expect(r.on).toEqual({ order: ['Mine', 'Visitors'], mine: true });
  expect(r.off).toEqual({ order: ['Visitors', 'Mine'], mine: false, local: true, stored: 'false', checked: false });
});

test('local bias toggle redraws at once, without waiting on ESPN', async ({ page }) => {
  const r = await page.evaluate(() => {
    let fetched = 0; const realFetch = window.fetch; window.fetch = () => { fetched++; return new Promise(() => {}); };
    let drawn = 0; const realHome = renderHome; renderHome = () => { drawn++; };
    location.hash = '#/';
    const before = localBias;
    document.getElementById('bias').click();
    const out = { flipped: localBias !== before, drawn, fetched };
    document.getElementById('bias').click();
    renderHome = realHome; window.fetch = realFetch;
    return out;
  });
  expect(r).toEqual({ flipped: true, drawn: 1, fetched: 0 });
});

test('home card: WIN badge comes after the league name, so league names line up', async ({ page }) => {
  const r = await page.evaluate(() => {
    const mine = TEAMS.find(t => t.league === 'nhl') || TEAMS[0];
    const g = won => ({ id:'1', league:mine.league, team:mine, state:'post', completed:true, detail:'Final', date:new Date(),
      home:{ id:mine.id, name:'Mine', abbr:'ME', score:won ? '4' : '2', winner:won }, away:{ id:'9991', name:'Others', abbr:'OT', score:won ? '2' : '4', winner:!won } });
    const lg = won => { const el = document.createElement('div'); el.innerHTML = card(g(won)); return el.querySelector('.meta .lg'); };
    const w = lg(true), l = lg(false);
    return { win:w.innerHTML.replace(/<[^>]+>/g, '|'), badgeLast:w.lastElementChild?.className, loss:l.textContent };
  });
  expect(r.win).toMatch(/^[^|]+\|WIN\|$/);
  expect(r.badgeLast).toBe('wbadge');
  expect(r.loss).not.toContain('WIN');
});

test('local bias: my defense\'s takeaways (interceptions, fumble recoveries) get their own flair', async ({ page }) => {
  const r = await page.evaluate(() => {
    const mine = TEAMS.find(t => t.league === 'nfl') || TEAMS[0];
    const me = { team: { id: mine.id, abbreviation: 'ME', shortDisplayName: 'Locals', color: 'aa0000' } };
    const them = { team: { id: '9991', abbreviation: 'OPP', shortDisplayName: 'Others', color: '0000aa' } };
    const g = { league: mine.league, away: them, home: me, byId: id => [me, them].find(c => String(c.team.id) === String(id)) };
    const pick = (offense, extra = {}) => ({ id: '1', type: { text: 'Pass Interception Return' }, start: { team: { id: offense } }, team: { id: offense }, possTeam: offense,
      text: 'S.Darnold pass short left INTERCEPTED by U.Stout at ME 47. U.Stout pushed ob at OPP 23 for 30 yards.', ...extra });
    const row = p => { const el = document.createElement('ul'); el.innerHTML = footballPlayRow(g, footballPlay(p)); return el.firstElementChild; };
    const takeaway = p => localTakeaway(g, footballPlay(p));
    const mineRow = row(pick('9991'));
    const out = {
      mine: { cls: mineRow.classList.contains('pick-mine'), banner: mineRow.querySelector('.pick-banner')?.textContent, tag: mineRow.querySelector('.fbtag')?.textContent, color: mineRow.style.getPropertyValue('--pc') },
      theirs: row(pick(mine.id)).classList.contains('pick-mine'),
      pickSix: takeaway(pick('9991', { type: { text: 'Interception Return Touchdown' }, scoringPlay: true, scoringType: { name: 'touchdown' }, team: { id: mine.id } })),
      run: takeaway({ type: { text: 'Rush' }, start: { team: { id: '9991' } }, text: 'J.Doe left tackle for 5 yards.' }),
    };
    // fumbles: who recovered it is end.team; "(Own)" means the offense kept it
    const fum = (offense, recover, extra = {}) => ({ id: '2', type: { text: 'Fumble Recovery (Opponent)' }, start: { team: { id: offense } }, end: { team: { id: recover } }, possTeam: offense,
      text: 'J.Doe left end to ME 30 for 3 yards. FUMBLES, RECOVERED by ME-F.Warner at ME 30. F.Warner to ME 42 for 12 yards.', ...extra });
    const fumRow = row(fum('9991', mine.id));
    out.fumble = { cls: fumRow.classList.contains('pick-mine'), banner: fumRow.querySelector('.pick-banner')?.textContent };
    out.theirFumble = takeaway(fum(mine.id, '9991'));
    out.ownFumble = takeaway(fum('9991', '9991', { type: { text: 'Fumble Recovery (Own)' } }));
    out.fumbleSix = takeaway(fum('9991', mine.id, { type: { text: 'Fumble Return Touchdown' }, scoringPlay: true, scoringType: { name: 'touchdown' }, team: { id: mine.id } }));
    setLocalBias(false); out.off = row(pick('9991')).classList.contains('pick-mine'); out.fumbleOff = takeaway(fum('9991', mine.id)); setLocalBias(true);
    return out;
  });
  expect(r.mine).toEqual({ cls: true, banner: 'Locals interception!', tag: 'Interception at ME 47 · 30-yd return', color: '#aa0000' });
  expect([r.theirs, r.pickSix, r.run, r.off]).toEqual([false, null, null, false]);
  expect(r.fumble).toEqual({ cls: true, banner: 'Locals fumble recovery!' });
  expect([r.theirFumble, r.ownFumble, r.fumbleSix, r.fumbleOff]).toEqual([null, null, null, null]);
});

test('local bias celebrates wins: game banner, home-card badge, hot streak', async ({ page }) => {
  const r = await page.evaluate(() => {
    const mine = TEAMS.find(t => t.league === 'nhl') || TEAMS[0];
    const c = (id, winner, extra = {}) => ({ winner, score: winner ? '4' : '2', team: { id, name: 'Locals', location: 'Town', color: '123456', ...extra } });
    const g = (win, state = 'post') => ({ league: mine.league, state, home: c(mine.id, win), away: c('9991', !win, { name: 'Others' }) });
    const card = (win, state = 'post') => localWin({ league: mine.league, state, home: { id: mine.id, winner: win }, away: { id: '9991', winner: !win } });
    const out = { banner: winBanner(g(true)), lossBanner: winBanner(g(false)), liveBanner: winBanner(g(true, 'in')), card: card(true), lossCard: card(false), liveCard: card(true, 'in') };
    // home-card rows: ESPN's standings streak, already worded
    cardStandings.set(cardStandingsKey({ league: mine.league }), { at: 1, value: new Map([[String(mine.id), { streak: 'Won 4 straight' }], ['9991', { streak: 'Won 5 straight' }]]) });
    const row = id => teamRow({ id, name: 'T', abbr: 'T' }, { league: mine.league, state: 'pre', team: mine });
    out.hot = row(mine.id).includes('🔥'); out.otherHot = row('9991').includes('🔥');
    setLocalBias(false); out.offBanner = winBanner(g(true)); out.offCard = card(true); out.offHot = row(mine.id).includes('🔥'); setLocalBias(true);
    return out;
  });
  expect(r.banner).toContain('Locals win!');
  expect(r.banner).toContain('class="confetti"');
  expect([r.lossBanner, r.liveBanner, r.offBanner]).toEqual(['', '', '']);
  expect([r.card, r.lossCard, r.liveCard, r.offCard]).toEqual([true, false, false, false]);
  expect([r.hot, r.otherHot, r.offHot]).toEqual([true, false, false]);
});

test('a game ESPN hasn\'t made official yet shows final once it can\'t continue', async ({ page }) => {
  const r = await page.evaluate(() => {
    const st = (period, detail, name = 'STATUS_IN_PROGRESS') => ({ period, type: { state: 'in', name, shortDetail: detail } });
    const f = (league, status, a, h, type = 2) => decidedFinal(league, status, a, h, type);
    return [
      f('nba', st(4, 'End of 4th'), '124', '119'),             // the Heat game: over
      f('nba', st(4, 'End of 4th'), '110', '110'),             // tied: overtime is coming
      f('nba', st(3, 'End of 3rd'), '90', '80'),               // not the last period
      f('nba', st(4, '1:38 - 4th'), '124', '119'),             // still playing
      f('nba', st(6, 'End of 2OT'), '130', '127'),
      f('nfl', st(4, 'End of 4th', 'STATUS_END_PERIOD'), '24', '17'),
      f('nfl', st(5, 'End of OT'), '20', '20'),                // a regular-season tie
      f('nfl', st(5, 'End of OT'), '20', '20', 3),             // the playoffs keep going
      f('nhl', st(3, 'End of 3rd'), '3', '2'),
      f('nhl', st(3, 'End of 3rd'), '2', '2'),
      f('nhl', st(5, 'End of Shootout'), '3', '3'),            // regular season: the shootout decides it
      f('mlb', st(9, 'Mid 9th'), '3', '5'),                    // home team ahead: no bottom of the 9th
      f('mlb', st(9, 'Mid 9th'), '5', '3'),                    // visitors ahead: the home team bats
      f('mlb', st(10, 'End 10th'), '4', '6'),
      f('usa.1', st(2, 'End of 2nd Half'), '1', '0'),          // soccer: ESPN posts FT itself
    ];
  });
  expect(r).toEqual(['Final', '', '', '', 'Final/2OT', 'Final', 'Final/OT', '', 'Final', '', 'Final/SO', 'Final', '', 'Final/10', '']);
});

test('scoreboard cards: a decided game that ESPN still lists as live is final, with a winner', async ({ page }) => {
  const g = await page.evaluate(() => {
    const e = { id: '1', date: '2026-11-29T20:00Z', competitions: [{ status: { period: 4, type: { state: 'in', name: 'STATUS_IN_PROGRESS', shortDetail: 'End of 4th' } },
      competitors: [{ homeAway: 'home', score: '119', team: { id: '5', abbreviation: 'CLE' } }, { homeAway: 'away', score: '124', team: { id: '14', abbreviation: 'MIA' } }] }] };
    const x = norm(e, { league: 'nba' });
    return { state: x.state, detail: x.detail, homeWin: x.home.winner, awayWin: x.away.winner };
  });
  expect(g).toEqual({ state: 'post', detail: 'Final', homeWin: false, awayWin: true });
});

test('top performers list my team first', async ({ page }) => {
  const r = await page.evaluate(() => {
    const mine = TEAMS.find(t => t.league === 'nfl') || TEAMS[0];
    const team = (id, name) => ({ team: { id, displayName: name, shortDisplayName: name } });
    const lead = (id, who) => ({ team: { id }, leaders: [{ displayName: 'Passing Yards', leaders: [{ athlete: { displayName: who }, displayValue: '100 YDS' }] }] });
    const order = (away, home) => { const el = document.createElement('div');
      el.innerHTML = leaders({ league: mine.league, away, home, s: { leaders: [lead(away.team.id, 'A'), lead(home.team.id, 'H')] } });
      return [...el.querySelectorAll('.teamhead')].map(x => x.textContent.trim()); };
    return { mineHome: order(team('9991', 'Visitors'), team(mine.id, 'Mine')), neither: order(team('9991', 'Visitors'), team('9992', 'Hosts')) };
  });
  expect(r.mineHome).toEqual(['Mine', 'Visitors']);   // my team is at home but still comes first
  expect(r.neither).toEqual(['Visitors', 'Hosts']);
});

test('game pages end with stat definitions for their sport', async ({ page }) => {
  const r = await page.evaluate(() => {
    const terms = league => { const el = document.createElement('div'); el.innerHTML = statGlossary({ league }); return [...el.querySelectorAll('dt')].map(x => x.textContent); };
    return { nhl: terms('nhl'), wnba: terms('wnba'), nfl: terms('college-football'), mlb: terms('mlb') };
  });
  expect(r.nhl).toEqual(expect.arrayContaining(['xG', 'HD', 'GSAx', 'OZ', 'GF / GA', 'TOL']));
  expect(r.wnba).toEqual(['TOL']);
  expect(r.nfl).toEqual(['TOL']);
  expect(r.mlb).toEqual([]); // nothing of ours to define
});

// Team colors on charts: two teams with similar primaries (Heat and Cavs, both wine red) get clearly different colors.
test('chart colors for teams with similar colors are made distinct', async ({ page }) => {
  const r = await page.evaluate(() => {
    const heat = { color: '98002e', alternateColor: 'f9a01b' }, cavs = { color: '860038', alternateColor: 'bc945c' };
    const { ac, hc } = teamColors(heat, cavs);
    return { ac, hc, dist: colorDist(ac, hc), same: teamColors({ color: '002244' }, { color: '002244' }) };
  });
  expect(r.dist).toBeGreaterThanOrEqual(70);
  expect(r.hc).not.toBe(r.ac);
  expect(colorDistOk(r.same)).toBe(true);
  function colorDistOk(c) { return c.ac !== c.hc; }
});

test('game preview injury report groups players like the team page', async ({ page }) => {
  const out = await page.evaluate(() => {
    const inj = (id, name, status, details) => ({ status, athlete:{ id, displayName:name, position:{ abbreviation:'WR' } }, details });
    const g = { league:'nfl', away:{ team:{ id:'25', displayName:'49ers' } }, home:{ team:{ id:'19', displayName:'Giants' } },
      s:{ injuries:[{ team:{ id:'25' }, injuries:[
        inj('1', 'Mac Jones', 'Questionable', { type:'Ankle', detail:'Not Specified', returnDate:'2026-12-06' }),
        inj('2', 'Deebo Samuel Sr.', 'Out', { type:'Shoulder', detail:'Soreness' }),
        inj('3', 'Kyle Juszczyk', 'Doubtful', { type:'Knee' }),
        inj('4', 'Nick Bosa', 'Injured Reserve', { type:'Knee' }),
        inj('5', 'Healthy Guy', 'Active', {})] }] } };
    g.px = { players:{}, playerErrors:new Set(), ranks:{} };
    const el = document.createElement('div'); el.innerHTML = pxOut(g);
    const sf = el.querySelector('.two > div');
    return { groups:[...sf.querySelectorAll('.outgrp')].map(x => x.textContent),
      rows:[...sf.querySelectorAll('.outblock')].map(b => [...b.querySelectorAll('li')].map(li => li.querySelector('.nm').textContent + (li.querySelector('.tagx') ? `[${li.querySelector('.tagx').textContent}]` : '')).join(',')),
      text:sf.textContent };
  });
  expect(out.groups).toEqual(['Injured reserve', 'Out', 'Day-to-day']);
  expect(out.rows).toEqual(['Nick Bosa', 'Deebo Samuel Sr.', 'Mac Jones[Questionable],Kyle Juszczyk[Doubtful]']);
  expect(out.text).not.toContain('Not Specified');
  expect(out.text).not.toContain('Healthy Guy');
});

test('game preview team matchup puts your team first with Local bias on', async ({ page }) => {
  const r = await page.evaluate(() => {
    const mine = TEAMS.find(t => t.league === 'nba') || TEAMS[0];
    const league = mine.league, other = '9991';
    const team = (id, abbreviation) => ({ team:{ id, abbreviation, displayName:abbreviation, shortDisplayName:abbreviation } });
    const box = (id, ppg, against) => ({ team:{ id }, statistics:[{ name:'avgPoints', displayValue:ppg }, { name:'avgPointsAgainst', displayValue:against }] });
    // your team at home: away/home order would put it second
    const g = { league, state:'pre', comp:{ date:'2026-12-11T03:00Z' }, away:team(other, 'VIS'), home:team(mine.id, 'MINE'),
      s:{ header:{ season:{ type:2 } }, boxscore:{ teams:[box(other, '110.0', '108.0'), box(mine.id, '115.5', '104.2')] } } };
    const read = () => { const el = document.createElement('div'); el.innerHTML = previewMatchup(g);
      return { head:[...el.querySelectorAll('thead th')].slice(1).map(th => th.textContent), points:[...el.querySelectorAll('tbody tr')][0]?.querySelectorAll('td b')[0]?.textContent }; };
    const on = read();
    setLocalBias(false);
    const off = read();
    setLocalBias(true);
    return { on, off, fam:fam(league) };
  });
  test.skip(r.fam !== 'nba', 'needs a basketball team in this region');
  expect(r.on).toEqual({ head:['MINE', 'VIS'], points:'115.5' });
  expect(r.off).toEqual({ head:['VIS', 'MINE'], points:'110.0' });
});

test('live runs and droughts: basketball runs, football points in a row, hockey goal and shot streaks', async ({ page }) => {
  const r = await page.evaluate(() => {
    const side = (id, abbreviation, homeAway) => ({ homeAway, team:{ id, abbreviation, displayName:abbreviation } });
    const away = side('1', 'DEN', 'away'), home = side('2', 'GS', 'home');
    const base = { state:'in', away, home, comp:{ status:{} }, byId:id => [away, home].find(c => String(c.team.id) === String(id)) };
    // basketball: plays with the running score; GS goes on an 18–4 run starting at 0:28.1 of the 2nd
    let a = 0, h = 0; // a game's plays start at 0–0
    const play = (per, clock, team, pts) => { if (team === '1') a += pts; else if (team === '2') h += pts;
      return { period:{ number:per }, clock:{ displayValue:clock }, team:{ id:team }, awayScore:a, homeScore:h, scoringPlay:pts > 0 }; };
    const nba = [play(2, '1:10', '1', 2), play(2, '28.1', '2', 3), play(3, '11:40', '2', 2), play(3, '11:10', '1', 2), play(3, '10:30', '2', 3),
      play(3, '10:00', '2', 2), play(3, '9:20', '1', 2), play(3, '9:00', '2', 3), play(3, '8:40', '2', 2), play(3, '8:20', '2', 3), play(3, '8:00', '1', 0), play(3, '5:30', '2', 0)];
    const ball = ballRuns({ ...base, league:'nba', s:{ plays:nba } });
    // DEN's last points at 9:20, last play at 5:30: 3:50 without scoring; GS scored 2:50 ago
    // football: KC 0–10, then 21 straight
    let fa = 0, fh = 0;
    const score = (team, pts) => { if (team === '1') fa += pts; else fh += pts; return { team:{ id:team }, awayScore:fa, homeScore:fh }; };
    const nfl = fbRuns({ ...base, league:'nfl', s:{ scoringPlays:[score('2', 7), score('2', 3), score('1', 7), score('1', 7), score('1', 7)] } });
    const nflShort = fbRuns({ ...base, league:'nfl', s:{ scoringPlays:[score('2', 7), score('1', 7)] } });
    // hockey: three straight goals by GS(2) after DEN's, and GS with the last 9 shots on goal; DEN without one since 1st 5:00
    const hp = [];
    let ha = 0, hh = 0;
    const hock = (per, clock, team, kind) => { if (kind === 'Goal') team === '1' ? ha++ : hh++;
      hp.push({ id:String(hp.length), type:{ text:kind }, period:{ number:per }, clock:{ displayValue:clock }, team:{ id:team }, scoringPlay:kind === 'Goal', awayScore:ha, homeScore:hh }); };
    hock(1, '4:00', '1', 'Goal'); hock(1, '5:00', '1', 'Shot');
    ['6:00', '7:00', '8:00', '9:00', '10:00', '11:00'].forEach(c => hock(1, c, '2', 'Shot'));
    hock(1, '12:00', '2', 'Goal'); hock(1, '13:00', '2', 'Goal'); hock(1, '15:00', '2', 'Goal');
    const hg = { ...base, league:'nhl', s:{ plays:hp, header:{ competitions:[{ competitors:[away, home], status:{} }], season:{ type:2 } } } };
    const nhl = nhlRuns(hg).map(f => f.text);
    // exactly 8 shots in a row and every attempt in the last 10 minutes: the streak still takes the momentum slot
    const hp8 = [{ id:'a', type:{ text:'Shot' }, period:{ number:1 }, clock:{ displayValue:'1:00' }, team:{ id:'1' } },
      ...['11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'].map((c, i) => ({ id:'b' + i, type:{ text:'Shot' }, period:{ number:1 }, clock:{ displayValue:c }, team:{ id:'2' } }))];
    const h8 = { ...hg, s:{ ...hg.s, plays:hp8 } };
    const el8 = document.createElement('div'); el8.innerHTML = nhlInsights(h8);
    const box8 = [...el8.querySelectorAll('li')].map(li => li.textContent);
    const el = document.createElement('div'); el.innerHTML = nhlInsights(hg);
    const box = [...el.querySelectorAll('li')].map(li => li.textContent);
    return { ball:ball.map(f => [f.text, f.positive, String(f.teamId)]), nfl:nfl.map(f => f.text), nflShort, nhl, box, box8,
      final:ballRuns({ ...base, state:'post', league:'nba', s:{ plays:nba } }) };
  });
  expect(r.ball).toEqual([['GS is on a 18–4 run since 0:28 in the 2nd.', true, '2'], ['DEN hasn\'t scored in 3:50.', false, '1']]);
  expect(r.nfl).toEqual(['DEN has scored 21 straight points.']);
  expect(r.nflShort).toEqual([]);
  expect(r.nhl).toEqual(['GS has scored 3 straight goals.', 'GS has the last 9 shots on goal.', 'DEN hasn\'t had a shot on goal in 10:00.']);
  // in the insights box, the shot streak takes the place of the 10-minute attempt share it would repeat
  expect(r.box).toEqual(expect.arrayContaining(['GS has scored 3 straight goals.', 'GS has the last 9 shots on goal.']));
  expect(r.box.join(' | ')).not.toContain('Momentum:');
  expect(r.box8).toContain('GS has the last 8 shots on goal.');
  expect(r.box8.join(' | ')).not.toContain('Momentum:');
  expect(r.final).toEqual([]); // finished games tell the story in the scoring summary instead
});

test('live basketball runs cope with plays missing a clock or period', async ({ page }) => {
  const r = await page.evaluate(() => {
    const side = (id, abbreviation) => ({ team:{ id, abbreviation } });
    const away = side('1', 'A'), home = side('2', 'B');
    const plays = [{ awayScore:0, homeScore:0 }, { period:{ number:'2' }, homeScore:2 }, { period:{ number:'unknown' }, clock:{ displayValue:'5:37' }, awayScore:0, homeScore:2 },
      { period:{ number:-1 }, awayScore:0, homeScore:12 }];
    return ballRuns({ league:'nba', state:'in', away, home, s:{ plays }, byId:id => [away, home].find(c => c.team.id === String(id)) }).map(f => f.text);
  });
  // no crash; a play without both scores is skipped, and without a valid period or clock the basketball model gives no
  // time, so neither a "since" nor a drought is made up
  expect(r).toEqual(['B is on a 12–0 run.']);
});

test('team matchup form during a game comes from the teams\' schedules', async ({ page }) => {
  const r = await page.evaluate(() => {
    const comp = (id, date, us, them, home, extra = 'Final') => ({ id, date, competitions:[{ status:{ type:{ completed:true, shortDetail:extra } },
      competitors:[{ homeAway:home ? 'home' : 'away', team:{ id:'1', abbreviation:'NJ' }, score:{ displayValue:String(us) }, winner:us > them },
        { homeAway:home ? 'away' : 'home', team:{ id:'9', abbreviation:'DET' }, score:{ displayValue:String(them) }, winner:them > us }] }] });
    const events = [comp('a', '2026-12-05T00:00Z', 7, 1, true), comp('b', '2026-12-07T00:00Z', 2, 3, false, 'Final/OT'),
      comp('c', '2026-12-09T00:00Z', 4, 2, true), comp('live', '2026-12-12T18:00Z', 1, 0, true, 'In Progress')];
    events[3].competitions[0].status.type.completed = false;
    const recent = scheduleRecentEvents(events, '1');
    // the game page, live, with ESPN's summary no longer carrying lastFiveGames
    const g = { league:'nhl', id:'live', state:'in', comp:{ date:'2026-12-12T18:00Z' }, s:{ header:{ season:{ year:2027 } } } };
    recentFormFallback.set(recentFormKey(g, '1'), { events:recent, at:Date.now() });
    const games = previewRecentGames(g, '1').map(x => `${x.result} ${x.scored}-${x.allowed}${x.scoreType ? ' ' + x.scoreType : ''} ${x.at} ${x.opponent}`);
    // a past season's game keeps its own schedule (and asks for that season's)
    const old = { ...g, id:'old', state:'post', comp:{ date:'2025-03-01T00:00Z' }, s:{ header:{ season:{ year:2025 } } } };
    const urls = [];
    const real = teamSchedule;
    window.teamSchedule = async url => { urls.push(url.replace(/^.*\/teams\//, '')); return { value:{ events:[] } }; };
    loadRecentForm({ league:'nhl', id:'old' }, { ...old, away:{ team:{ id:'1' } } });
    const oldGames = previewRecentGames(old, '1');
    window.teamSchedule = real;
    recentFormFallback.delete(recentFormKey(g, '1'));
    return { recent:recent.map(e => `${e.id} ${e.gameResult} ${e.score} ${e.atVs}`), games, oldGames:oldGames.length, urls, keys:[recentFormKey(g, '1'), recentFormKey(old, '1')] };
  });
  expect(r.recent).toEqual(['a W 7-1 vs', 'b L 2-3 OT @', 'c W 4-2 vs']); // the game in progress isn't a result yet
  expect(r.games).toEqual(['W 4-2 vs DET', 'OTL 2-3 OT @ DET', 'W 7-1 vs DET']);
  expect(r.oldGames).toBe(0); // not this season's games
  expect(r.urls).toEqual(['1/schedule?seasontype=2&season=2025', '1/schedule?seasontype=3&season=2025']);
  expect(r.keys).toEqual(['nhl:2027:1', 'nhl:2025:1']);
});

test('goalie save-percentage streaks cover the last 3 starts', async ({ page }) => {
  const r = await page.evaluate(() => {
    const start = (saves, shots) => ({ result:'L', st:{ gameStarted:1, saves, shotsAgainst:shots } });
    const sv = evs => nhlStreaksFor(evs, true).filter(s => s.kind === 'sv').map(s => `${s.hot ? 'hot' : 'cold'} ${s.text}`);
    return {
      cold:sv([start(20, 25), start(22, 25), start(21, 25), start(40, 40), start(40, 40)]), // the two great starts before don't count
      hot:sv([start(29, 30), start(28, 30), start(28, 30)]),
      two:sv([start(10, 20), start(10, 20)]),
    };
  });
  expect(r.cold).toEqual(['cold .840 SV% over his last 3 starts']);
  expect(r.hot).toEqual(['hot .944 SV% over his last 3 starts']);
  expect(r.two).toEqual([]); // not enough starts yet
});
