const { test, expect } = require('./helpers');
const nfl = require('./fixtures/nfl-live-summary.json'); // Chicago at Detroit, second quarter
const college = require('./fixtures/college-football-2ot.json'); // Washington at Oregon, final

test.beforeEach(async ({ page }) => {
  await page.goto('/#/changelog');
});

test('NFL summary supplies live possession, punts and defensive scores without repeating the active drive', async ({ page }) => {
  const m = await page.evaluate(s => footballFromEspn(s), nfl);
  expect(m.teams.map(t => [t.abbr, t.side, t.score])).toEqual([['CHI', 'away', 10], ['DET', 'home', 12]]);
  expect(m.status).toMatchObject({ state:'in', period:2, overtime:0, clock:'0:28' });
  expect(m.drives).toHaveLength(11);
  expect(m.drives.filter(d => d.current).map(d => d.id)).toEqual(['40187308111']);
  expect(m.drives.at(-1).playIds).toHaveLength(9);
  expect(m.plays).toHaveLength(93);
  expect(new Set(m.plays.map(p => p.id)).size).toBe(93);
  expect(m.situation).toMatchObject({ teamId:'8', spot:'DET 40', yardsToGoal:60, down:1, distance:10 });
  const punt = m.plays.find(p => p.id === '401873081609');
  expect(punt).toMatchObject({ label:'Punt', possessionTeamId:'8', start:{ teamId:'8', spot:'DET 20', down:4 },
    end:{ teamId:'3', spot:'CHI 38', down:1 } });
  expect(m.scoringPlays).toHaveLength(5);
  expect(m.scoringPlays.at(-1)).toMatchObject({
    possessionTeamId:'3', scoringKind:'safety', scoringTeamId:'8', score:{ away:10, home:12 },
  });
});

test('college summary uses the same model for an untimed two-overtime final', async ({ page }) => {
  const m = await page.evaluate(s => footballFromEspn(s), college);
  expect(m.teams.map(t => [t.abbr, t.side, t.score])).toEqual([['WASH', 'away', 33], ['ORE', 'home', 27]]);
  expect(m.status).toEqual({ state:'post', period:6, overtime:2, clock:null, label:'Final/2OT', breakKind:null });
  expect(m.plays).toHaveLength(190);
  expect(m.drives).toHaveLength(26);
  expect(m.drives.at(-1)).toMatchObject({
    teamId:'2483', result:'DOWNS', label:'Downs', current:false, playCount:4, yards:3,
    start:{ period:6, spot:'WASH 25' }, end:{ period:6, spot:'WASH 22' },
  });
  expect(m.plays.at(-1)).toMatchObject({ period:6, label:'End of Game', score:{ away:33, home:27 } });
  expect(m.scoringPlays).toHaveLength(11);
  expect(m.scoringPlays.at(-1)).toMatchObject({ period:6, scoringKind:'touchdown', scoringTeamId:'264' });
  expect(m.situation).toBeNull();
});

test('live situation prefers the receiving team after a punt and clears after a score or break', async ({ page }) => {
  const r = await page.evaluate(() => {
    const comp = { status:{ period:2, type:{ state:'in' } } };
    const punt = { id:1, type:{ text:'Punt' }, start:{ team:{ id:8 } },
      end:{ team:{ id:3 }, down:1, distance:10, yardsToEndzone:60, downDistanceText:'1st & 10 at CHI 40' } };
    const touchdown = { ...punt, id:2, type:{ text:'Passing Touchdown' }, scoringPlay:true };
    const halftime = { ...punt, id:3, type:{ text:'End of Half' } };
    const failedTry = { ...punt, id:4, type:{ text:'Two-Point Conversion Failed' } };
    const model = (plays, sit) => footballFromEspn({ header:{ competitions:[comp] }, plays }, sit);
    const wrongTeam = { possession:8, possessionText:'DET 40' };
    const oldPlay = { possession:3, possessionText:'CHI 44', lastPlay:{ id:0 } };
    const fresh = { possession:3, possessionText:'50', yardLine:50, down:2, distance:5, lastPlay:{ id:1 } };
    return {
      wrongTeam:model([punt], wrongTeam).situation, oldPlay:model([punt], oldPlay).situation,
      fresh:model([punt], fresh).situation, touchdown:model([punt, touchdown], fresh).situation,
      halftime:model([punt, halftime], fresh).situation, failedTry:model([touchdown, failedTry]).situation,
    };
  });
  expect(r.wrongTeam).toMatchObject({ teamId:'3', spot:'CHI 40', down:1, distance:10 });
  expect(r.oldPlay).toEqual(r.wrongTeam);
  expect(r.fresh).toMatchObject({ teamId:'3', spot:'50', yardsToGoal:50, down:2, distance:5 });
  expect(r.touchdown).toBeNull();
  expect(r.halftime).toBeNull();
  expect(r.failedTry).toBeNull();
});

test('NFL official timeout after a touchdown keeps possession cleared until the kickoff', async ({ page }) => {
  const r = await page.evaluate(s => {
    const driveIndex = s.drives.previous.findIndex(d => d.id === '4018730815');
    const previous = s.drives.previous.slice(0, driveIndex + 1);
    const nextDrive = s.drives.previous[driveIndex + 1];
    const kickoff = nextDrive.plays[0];
    s.drives = { previous };
    const stopped = footballFromEspn(s, { possession:'8', possessionText:'DET 35' });
    s.drives.current = { ...nextDrive, plays:[kickoff] };
    const resumed = footballFromEspn(s);
    return { last:stopped.plays.at(-1), stopped:stopped.situation, resumed:resumed.situation };
  }, nfl);
  expect(r.last).toMatchObject({ id:'4018730811117', label:'Official Timeout' });
  expect(r.stopped).toBeNull();
  expect(r.resumed).toMatchObject({ teamId:'3', down:1 });
});

test('college timeout keeps the end position and fills in the upcoming down from the start', async ({ page }) => {
  const r = await page.evaluate(s => {
    const driveIndex = s.drives.previous.findIndex(d => d.plays.some(p => p.id === '401858541506'));
    const drive = s.drives.previous[driveIndex];
    const timeoutIndex = drive.plays.findIndex(p => p.id === '401858541506');
    s.drives = { previous:s.drives.previous.slice(0, driveIndex), current:{ ...drive, plays:drive.plays.slice(0, timeoutIndex + 1) } };
    s.header.competitions[0].status = { type:{ state:'in' }, period:3, displayClock:'3:14' };
    const m = footballFromEspn(s);
    return { last:m.plays.at(-1), situation:m.situation };
  }, college);
  expect(r.last.end).toMatchObject({ down:null, spot:'', yardsToGoal:74 });
  expect(r.situation).toMatchObject({ teamId:'264', spot:'WASH 26', yardsToGoal:74, down:2, distance:4,
    downDistanceText:'2nd & 4 at WASH 26', shortDownDistanceText:'2nd & 4' });
});

test('partial summaries preserve zero scores, omitted fields and a scoring-summary-only play', async ({ page }) => {
  const r = await page.evaluate(() => {
    const empty = footballFromEspn();
    const summary = { header:{ competitions:[{
      competitors:[{ homeAway:'home', team:{ id:2 }, score:{ displayValue:'0' } }, { homeAway:'away', team:{ id:1 } }],
      status:{ type:{ state:'pre' } },
    }] }, scoringPlays:[{ id:'score', team:{ id:1 }, scoringType:{ name:'field-goal' }, awayScore:3 }] };
    const pregame = footballFromEspn(summary);
    const first = { id:'first', sequenceNumber:'1', type:{ text:'Rush' }, start:{ down:0, yardsToEndzone:120 } };
    const second = { id:'second', sequenceNumber:'2', type:{ text:'Rush' }, statYardage:-1 };
    const latest = { id:'latest', sequenceNumber:'3', type:{ text:'Rush' } };
    summary.drives = {
      previous:[{ id:10, team:{ id:1 }, plays:[first, latest] }],
      current:{ id:'10', plays:[{ id:'first', text:'Corrected call' }, second, latest] },
    };
    const partial = footballFromEspn(summary);
    return { empty, pregame, partial, sourceUnchanged:!('text' in first) };
  });
  expect(r.empty).toMatchObject({ plays:[], drives:[], teams:[], situation:null });
  expect(r.pregame.teams.map(t => t.score)).toEqual([null, 0]);
  expect(r.pregame.situation).toBeNull();
  expect(r.pregame.scoringPlays).toMatchObject([{ id:'score', driveId:null, scoringTeamId:'1', score:{ away:3, home:null } }]);
  expect(r.partial.drives).toMatchObject([{ id:'10', teamId:'1', current:true, playIds:['first', 'second', 'latest'] }]);
  expect(r.partial.plays).toMatchObject([
    { id:'first', label:'Rush', text:'Corrected call', period:null, clock:null, possessionTeamId:'1', start:{ down:null, yardsToGoal:null } },
    { id:'second', yards:-1 },
    { id:'latest' },
  ]);
  expect(r.sourceUnchanged).toBe(true);
});

test('live NFL Gamecast and play-by-play share the current drive and the scoring ledger', async ({ page }) => {
  const summary = structuredClone(nfl);
  const comp = summary.header.competitions[0], drive = summary.drives.current;
  summary.drives.previous.find(d => d.id === drive.id).plays.pop();
  const call = drive.plays.at(-1);
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:summary }));
  await page.route(/\/football\/nfl\/scoreboard(?:\?|$)/, route => route.fulfill({ json:{
    events:[{ id:comp.id, competitions:[{ ...comp, situation:{ possession:'8', possessionText:'DET 40', homeTimeouts:2, awayTimeouts:3 } }] }],
  } }));
  await page.goto(`/#/g/nfl/${comp.id}`);
  await expect(page.locator('.fbposs .fbword')).toHaveText('1st & 10 at DET 40');
  await expect(page.getByText('Timeouts: CHI 3 · DET 2')).toBeVisible();
  const latest = page.locator('.panel .box').filter({ has:page.getByRole('heading', { name:/^Latest plays/ }) });
  await expect(latest.locator('li').first()).toContainText(call.text);
  const scores = page.locator('.panel .box').filter({ has:page.getByRole('heading', { name:/^Scoring summary/ }) });
  const safety = scores.locator('li').last();
  await expect(safety.locator('.gstr')).toHaveText('Safety');
  await expect(safety.locator('.scr')).toHaveText('10–12');
  await expect(safety.locator('img')).toHaveAttribute('src', /\/det\.png/);
  await page.getByRole('tab', { name:'Play-by-Play' }).click();
  const current = page.locator('.drive[open]');
  await expect(current).toHaveAttribute('data-id', 'd' + drive.id);
  await expect(current.locator('li')).toHaveCount(drive.plays.length);
  await expect(current.locator('li').first()).toContainText(call.text);
  await expect(page.getByText('Punt from DET 20')).toBeVisible();
});

test('the NFL warning keeps its countdown when the current drive logs it and clears in the next quarter', async ({ page }) => {
  const start = new Date('2026-11-26T19:19:03Z'), seenAt = new Date(+start + 1000);
  await page.clock.install({ time:start });
  await page.clock.pauseAt(seenAt);
  const summary = structuredClone(nfl);
  const comp = summary.header.competitions[0];
  const drive = summary.drives.previous.find(d => d.id === '40187308110');
  const [sack, warning] = drive.plays;
  comp.status.displayClock = '2:00';
  summary.drives = { previous:[{ ...drive, plays:[sack] }] };
  let requests = 0;
  await page.route(/\/summary\?event=/, route => {
    requests++;
    return route.fulfill({ json:summary });
  });
  await page.route(/\/football\/nfl\/scoreboard(?:\?|$)/, route => route.fulfill({ json:{ events:[{ id:comp.id, competitions:[comp] }] } }));
  await page.goto(`/#/g/nfl/${comp.id}`);
  const timer = page.locator('.brk');
  await expect(timer).toHaveText('Two-minute warning · ~2:40 left');

  const logged = { ...warning, type:{ id:75 }, wallclock:new Date(+seenAt + 5000).toISOString() };
  summary.drives.current = { ...drive, plays:[sack, logged] };
  await page.clock.runFor(5000);
  await expect.poll(() => requests).toBe(2);
  await expect.poll(() => page.evaluate(() => view.lastPlayId)).toBe(logged.id);
  await expect(timer).toHaveText('Two-minute warning · ~2:35 left');

  comp.status.period = 3;
  comp.status.displayClock = '15:00';
  await page.clock.runFor(5000);
  await expect.poll(() => requests).toBe(3);
  await expect(timer).toHaveCount(0);
});

test('college football final shows the second overtime in the scoring summary and drive log', async ({ page }) => {
  await page.route(/\/summary\?event=/, route => route.fulfill({ json:college }));
  await page.goto(`/#/g/college-football/${college.header.id}`);
  await page.getByRole('tab', { name:'Summary', exact:true }).click();
  const scores = page.locator('.panel .box').filter({ has:page.getByRole('heading', { name:/^Scoring summary/ }) });
  const touchdown = scores.locator('li').last();
  await expect(touchdown.locator('.clk')).toHaveText('2OT 0:00');
  await expect(touchdown.locator('.scr')).toHaveText('33–27');
  await page.getByRole('tab', { name:'Play-by-Play' }).click();
  const lastDrive = page.locator('.drive').last();
  await expect(lastDrive.locator('summary')).toContainText('Downs at WASH 22 · 4th & 7');
  await expect(lastDrive.locator('summary .small')).toHaveText('2OT');
  await lastDrive.locator('summary').click();
  await expect(lastDrive.locator('li').last()).toContainText('End of OT.');
});
