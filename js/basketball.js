/* ---------- Basketball game model ----------
   Shared by NBA and WNBA. Times are seconds, and scores are numbers or null.

   BasketballGame {
     teams:[{ id, side, abbr, name, score }],   away first
     status:{ state, period, clock, remainingSeconds, elapsedSeconds },
     plays:[BasketballPlay],                  in feed order, unique by ID when present
     scoringPlays:[BasketballPlay]
   }
   BasketballPlay {
     id, period, clock, remainingSeconds, elapsedSeconds, teamId, label, text,
     scoring, points, score:{ away, home }, wallclockMs,
     shot:{ attemptedPoints, made, location:{ x, y }|null }|null
   }
   label is ESPN's play type ("Full Timeout", "Substitution", "End Period"); clock is ESPN's display ("6:01", "28.1").
   wallclockMs is when the play was logged, or null.
   A shot location is in feet in ESPN's court coordinates (basket about 25, 2).
   Free throws and shots without a valid location still belong to the play log.
*/

function basketballNumber(value){
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
const basketballScore = value => {
  const n = basketballNumber(scoreOf(value));
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};
const basketballId = value => value == null || value === '' ? null : String(value);

function basketballTime(format, period, displayClock, clockValue){
  const clock = String(displayClock ?? '').trim();
  const match = /^(?:(\d+):([0-5]\d(?:\.\d+)?)|(\d+(?:\.\d+)?))$/.exec(clock);
  // ESPN switches from m:ss to decimal seconds in the last minute.
  const remaining = match ? Number(match[1] ?? 0) * 60 + Number(match[2] ?? match[3]) : basketballNumber(clockValue);
  const remainingSeconds = remaining != null && remaining >= 0 ? remaining : null;
  let elapsedSeconds = null;
  if (period != null && remainingSeconds != null) {
    const { regulationPeriods, quarterSeconds, overtimeSeconds } = format;
    const overtime = period > regulationPeriods;
    const length = overtime ? overtimeSeconds : quarterSeconds;
    const before = overtime ? regulationPeriods * quarterSeconds + (period - regulationPeriods - 1) * overtimeSeconds
      : (period - 1) * quarterSeconds;
    if (remainingSeconds <= length) elapsedSeconds = before + length - remainingSeconds;
  }
  return { period, clock:match ? clock : null, remainingSeconds, elapsedSeconds };
}

function basketballShot(raw, label, text, made){
  if (!raw.shootingPlay) return null;
  const points = basketballScore(raw.pointsAttempted);
  const freeThrow = points === 1 || /free[ -]throw/i.test(label);
  const attemptedPoints = freeThrow ? 1 : points === 2 || points === 3 ? points : /\b(?:three|3)[ -]point\b/i.test(text) ? 3 : 2;
  const x = basketballNumber(raw.coordinate?.x), y = basketballNumber(raw.coordinate?.y);
  // ESPN uses large negative sentinels for missing coordinates. Keep long heaves with real locations.
  const location = !freeThrow && x != null && y != null && Math.abs(x) < 100 && Math.abs(y) < 100 ? { x, y } : null;
  return { attemptedPoints, made, location };
}

function basketballFromEspn(summary, league){
  const comp = summary?.header?.competitions?.[0], status = comp?.status;
  const format = {
    regulationPeriods:periodNumber(summary?.format?.regulation?.periods) ?? 4,
    quarterSeconds:periodNumber(summary?.format?.regulation?.clock) ?? (league === 'wnba' ? 600 : 720),
    overtimeSeconds:periodNumber(summary?.format?.overtime?.clock) ?? 300,
  };
  const teams = ['away', 'home'].flatMap(side => {
    const c = comp?.competitors?.find(x => x.homeAway === side);
    const id = basketballId(c?.team?.id ?? c?.id);
    return id == null ? [] : [{ id, side, abbr:c.team?.abbreviation || '', name:c.team?.displayName || '', score:basketballScore(c.score) }];
  });
  const plays = [], seen = new Set();
  for (const raw of summary?.plays || []) {
    const id = basketballId(raw.id);
    if (id != null && seen.has(id)) continue;
    if (id != null) seen.add(id);
    const label = raw.type?.text || '', text = raw.text || '', scoring = !!raw.scoringPlay;
    const time = basketballTime(format, periodNumber(raw.period?.number), raw.clock?.displayValue, raw.clock?.value);
    plays.push({
      id, ...time, teamId:basketballId(raw.team?.id), label, text, scoring, points:basketballScore(raw.scoreValue),
      score:{ away:basketballScore(raw.awayScore), home:basketballScore(raw.homeScore) },
      wallclockMs:Number.isFinite(Date.parse(raw.wallclock)) ? Date.parse(raw.wallclock) : null,
      shot:basketballShot(raw, label, text, scoring),
    });
  }
  const last = plays.findLast(p => p.period != null);
  const period = periodNumber(status?.period) ?? last?.period ?? null;
  const end = status?.type?.state === 'post' && last?.period === period ? last : null;
  const time = basketballTime(format, period, status?.displayClock ?? end?.clock, status?.clock ?? end?.remainingSeconds);
  return {
    teams, status:{ state:status?.type?.state ?? null, ...time },
    plays, scoringPlays:plays.filter(p => p.scoring),
  };
}

/* ---------- Labels from the model ---------- */
// Q1–Q4, then OT, 2OT…
const basketballPer = n => n == null ? '' : n <= 4 ? `Q${n}` : n === 5 ? 'OT' : `${n - 4}OT`;
const basketballClk = p => `${basketballPer(p.period)} ${p.clock || ''}`;
// The running score after a play
const basketballPlayScore = p => `${esc(p.score.away ?? '')}–${esc(p.score.home ?? '')}`;

// A new summary replaces the cache entry used by the renderer. Filter changes reuse the parsed plays.
const basketballModels = new WeakMap();
function basketballGame(g){
  if (!g.s || fam(g.league) !== 'nba') return null;
  const entry = basketballModels.get(g.s);
  if (entry?.league === g.league) return entry.model;
  const model = basketballFromEspn(g.s, g.league);
  basketballModels.set(g.s, { league:g.league, model });
  return model;
}
// The Plays tab: every play, by quarter
function basketballPlaysTab(g, live){
  const all = basketballGame(g)?.plays || [];
  if (!all.length) return `<div class="empty">No plays yet.</div>`;
  const periods = all.map(p => p.period), { period } = gameUi(g);
  let list = period === 'all' ? all : all.filter(p => p.period === Number(period));
  if (live) list = [...list].reverse();
  if (period === 'all' && list.length > 400) list = live ? list.slice(0, 400) : list;
  return `<div class="box">${periodChips(g, periods, basketballPer)}<ul class="plays">${list.map(p => basketballPlayRow(g, p)).join('')}</ul></div>`;
}
